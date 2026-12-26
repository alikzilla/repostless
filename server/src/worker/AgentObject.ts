import { DurableObject } from 'cloudflare:workers';
import type { AgentInfo, AgentMessage, ScrapeJob } from '@rg/shared';
import type { PlayedPosts } from '../room/RoomCore.js';
import { roomOf, type Env } from './env.js';

/** Комнату, о которой давно не слышно, агент забывает: она живёт сутки. */
const ROOM_TTL_MS = 25 * 60 * 60 * 1000;
/** Столько сыгранный пост точно не повторяется в других комнатах: хватает на вечер. */
const PLAYED_RECENT_MS = 24 * 60 * 60 * 1000;
/** Столько помним сыгранное вообще: дольше суток пост просто идёт последним в очереди. */
const PLAYED_KEEP_MS = 90 * 24 * 60 * 60 * 1000;

/**
 * Демо-агент (`npm run agent:demo`) и общая память сайта. В настоящей игре посты
 * приносит расширение в браузере ведущего, агент для неё не нужен.
 * Объект держит соединение с агентом, очередь заданий (она переживает и обрыв, и
 * засыпание объекта), список комнат, которым надо сказать, что ноутбук
 * появился или пропал, и id сыгранных постов: они не повторяются и в новой комнате.
 */
export class AgentObject extends DurableObject<Env> {
  private readonly sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, json TEXT NOT NULL, created INTEGER NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS rooms (code TEXT PRIMARY KEY, seen INTEGER NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS played (id TEXT PRIMARY KEY, at INTEGER NOT NULL)');
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  // ─── Для комнат и воркера ──────────────────────────────────────

  async status(): Promise<AgentInfo & { lanUrl: string | null }> {
    return { ...this.info(), lanUrl: this.online() ? this.getMeta('lanUrl') : null };
  }

  /** Новая комната: ей сообщат, когда ноутбук подключится или отвалится. */
  async register(code: string): Promise<AgentInfo> {
    this.touchRoom(code);
    return this.info();
  }

  /** Отдать поиск ноутбуку. Ноутбука нет — задание ждёт его в очереди. */
  async requestScrape(req: Omit<ScrapeJob, 'id'>): Promise<AgentInfo> {
    this.touchRoom(req.code);
    // Тот же игрок уже ждёт поиска: старое задание больше не нужно.
    for (const row of this.sql.exec<{ id: string; json: string }>('SELECT id, json FROM jobs').toArray()) {
      const job = JSON.parse(row.json) as ScrapeJob;
      if (job.code === req.code && job.playerId === req.playerId) this.sql.exec('DELETE FROM jobs WHERE id = ?', row.id);
    }
    const job: ScrapeJob = { ...req, id: crypto.randomUUID() };
    this.sql.exec('INSERT INTO jobs (id, json, created) VALUES (?, ?, ?)', job.id, JSON.stringify(job), Date.now());
    const ws = this.socket();
    if (ws) ws.send(JSON.stringify({ e: 'scrape', d: job }));
    return this.info();
  }

  /** Комната показала эти посты. */
  async recordPlayed(postIds: string[]): Promise<void> {
    const now = Date.now();
    for (const id of postIds)
      this.sql.exec('INSERT INTO played (id, at) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET at = excluded.at', id, now);
    this.sql.exec('DELETE FROM played WHERE at < ?', now - PLAYED_KEEP_MS);
  }

  /** Какие из этих постов уже играли в других комнатах. */
  async playedAmong(postIds: string[]): Promise<PlayedPosts> {
    const recentFrom = Date.now() - PLAYED_RECENT_MS;
    const out: PlayedPosts = { recent: [], before: [] };
    for (const id of postIds) {
      const row = this.sql.exec<{ at: number }>('SELECT at FROM played WHERE id = ?', id).toArray()[0];
      if (row) (row.at >= recentFrom ? out.recent : out.before).push(id);
    }
    return out;
  }

  // ─── Соединение с ноутбуком ─────────────────────────────────────

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Нужен WebSocket', { status: 426 });
    }
    // Второй ноутбук сменяет первый: так проще, чем делить задания.
    for (const old of this.ctx.getWebSockets()) {
      try {
        old.close(4000, 'replaced');
      } catch {
        // уже закрыт
      }
    }
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    if (typeof raw !== 'string' || raw.length > 4 * 1024 * 1024) return;
    let msg: AgentMessage;
    try {
      msg = JSON.parse(raw) as AgentMessage;
    } catch {
      return;
    }
    if (msg.e === 'hello') {
      ws.serializeAttachment({ ready: true });
      this.setMeta('mock', msg.d.mock ? '1' : '0');
      this.setMeta('lanUrl', msg.d.lanUrl ?? '');
      // Всё, что накопилось, пока ноутбука не было.
      for (const row of this.sql.exec<{ json: string }>('SELECT json FROM jobs ORDER BY created').toArray()) {
        ws.send(JSON.stringify({ e: 'scrape', d: JSON.parse(row.json) as ScrapeJob }));
      }
      await this.notifyRooms();
      return;
    }
    const job = this.job(msg.d.jobId);
    if (!job) return;
    const room = roomOf(this.env, job.code);
    if (msg.e === 'started') {
      await room.scrapeStarted(job.playerId, job.nick);
      return;
    }
    if (msg.e === 'profile') {
      await room.scrapeProfile(job.playerId, job.nick, msg.d.profile);
      return;
    }
    if (msg.e === 'result') {
      this.sql.exec('DELETE FROM jobs WHERE id = ?', job.id);
      const { jobId: _id, ...outcome } = msg.d;
      await room.scrapeDone(job.playerId, job.nick, outcome, this.info(), await this.playedAmong(outcome.posts.map((p) => p.id)));
    }
  }

  override async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code, reason);
    } catch {
      // уже закрыт
    }
    if (code !== 4000) await this.notifyRooms(ws);
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    await this.notifyRooms(ws);
  }

  // ─── Внутреннее ─────────────────────────────────────────────────

  private socket(gone?: WebSocket): WebSocket | null {
    return (
      this.ctx
        .getWebSockets()
        .find(
          (ws) =>
            ws !== gone &&
            ws.readyState === WebSocket.OPEN &&
            (ws.deserializeAttachment() as { ready?: boolean } | null)?.ready === true,
        ) ?? null
    );
  }

  private online(gone?: WebSocket): boolean {
    return this.socket(gone) !== null;
  }

  private info(gone?: WebSocket): AgentInfo {
    // Демо — пока агент на связи: без него комната настоящая.
    const online = this.online(gone);
    return { online, mock: online && this.getMeta('mock') === '1' };
  }

  private job(id: string): ScrapeJob | null {
    const row = this.sql.exec<{ json: string }>('SELECT json FROM jobs WHERE id = ?', id).toArray()[0];
    return row ? (JSON.parse(row.json) as ScrapeJob) : null;
  }

  private touchRoom(code: string): void {
    this.sql.exec(
      'INSERT INTO rooms (code, seen) VALUES (?, ?) ON CONFLICT (code) DO UPDATE SET seen = excluded.seen',
      code,
      Date.now(),
    );
  }

  /** Сказать живым комнатам, что ноутбук появился или пропал. */
  private async notifyRooms(gone?: WebSocket): Promise<void> {
    const old = Date.now() - ROOM_TTL_MS;
    this.sql.exec('DELETE FROM rooms WHERE seen < ?', old);
    this.sql.exec('DELETE FROM jobs WHERE created < ?', old);
    const info = this.info(gone);
    const codes = this.sql.exec<{ code: string }>('SELECT code FROM rooms').toArray().map((r) => r.code);
    await Promise.all(
      codes.map((code) =>
        roomOf(this.env, code)
          .agentChanged(info)
          .catch((e: unknown) => console.error(`[agent] комната ${code}:`, e)),
      ),
    );
  }

  private getMeta(key: string): string | null {
    const row = this.sql.exec<{ value: string }>('SELECT value FROM meta WHERE key = ?', key).toArray()[0];
    return row?.value || null;
  }

  private setMeta(key: string, value: string): void {
    this.sql.exec(
      'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
      key,
      value,
    );
  }
}
