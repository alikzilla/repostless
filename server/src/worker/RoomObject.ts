import { DurableObject } from 'cloudflare:workers';
import { CLOSE_ROOM_GONE, type AgentInfo, type Post, type ScrapeProfile } from '@rg/shared';
import { RoomCore, type Connection, type ConnectionData, type PlayedPosts, type ScrapeOutcome, type StoredRoom } from '../room/RoomCore.js';
import { agentOf, type Env } from './env.js';

/** Файлов фото-постов на комнату: восемь игроков с запасом, но не бесплатный хостинг. */
const MAX_MEDIA_FILES = 2000;
/** Итог сбора по игроку — до 80 постов со ссылками TikTok. */
const MAX_MESSAGE = 512 * 1024;

/** Комната живёт сутки с момента создания, потом стирается сама. */
export const ROOM_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const EMPTY: ConnectionData = { role: null, playerId: null };

function hex(bytes: number): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Одна комната. WebSocket всех участников держится через Hibernation API: между
 * сообщениями объект может уснуть и не тратить бесплатные лимиты, а соединения
 * остаются открытыми. Поэтому всё нужное лежит в SQLite объекта, а таймеры
 * раунда и голоса ботов идут на будильнике объекта.
 *
 * Посты игроков пишутся отдельно от состояния: их много, а меняются они только
 * когда приходит результат поиска.
 */
export class RoomObject extends DurableObject<Env> {
  private readonly sql: SqlStorage;
  private readonly core: RoomCore;
  private readonly wrappers = new WeakMap<WebSocket, Connection>();
  /** Посты игроков, уже записанные в таблицу: сверяем по ссылке. */
  private savedPosts = new Map<string, Post[]>();
  private createdAt = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS posts (player TEXT PRIMARY KEY, json TEXT NOT NULL)');
    // Пульс клиента отвечается без пробуждения объекта.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    this.core = new RoomCore({
      connections: () => this.openSockets().map((ws) => this.wrap(ws)),
      save: (room) => this.save(room),
      setAlarm: (at) => {
        if (at !== null) void this.ctx.storage.setAlarm(at);
        else this.scheduleExpiry();
      },
      scrape: (req) => {
        const code = this.core.room?.code;
        if (!code) return;
        this.ctx.waitUntil(
          agentOf(this.env)
            .requestScrape({ ...req, code })
            .then((agent) => {
              if (agent.online !== this.core.agent.online || agent.mock !== this.core.agent.mock) this.core.agentChanged(agent);
            })
            .catch((e: unknown) => console.error('[room] поиск не отдан ноутбуку:', e)),
        );
      },
      collected: (playerId, nick, outcome) => {
        this.ctx.waitUntil(
          agentOf(this.env)
            .playedAmong(outcome.posts.map((p) => p.id))
            .catch((e: unknown) => {
              console.error('[room] не узнал сыгранные посты:', e);
              return undefined;
            })
            .then((played) => this.core.scrapeDone(playerId, nick, outcome, this.core.agent, played)),
        );
      },
      played: (postIds) => {
        this.ctx.waitUntil(
          agentOf(this.env)
            .recordPlayed(postIds)
            .catch((e: unknown) => console.error('[room] сыгранные посты не записаны:', e)),
        );
      },
      now: () => Date.now(),
      random: () => Math.random(),
      randomToken: hex,
    });
    this.load();
  }

  // ─── Вызовы от воркера и агента ─────────────────────────────────

  /** Создать комнату с этим кодом. false — код занят живой комнатой. */
  async create(code: string, hostToken: string): Promise<boolean> {
    if (this.core.room && !this.expired()) return false;
    this.erase();
    const agent = await agentOf(this.env).register(code);
    this.createdAt = Date.now();
    this.core.create(code, hostToken, agent);
    this.createdAt = this.core.room!.createdAt;
    return true;
  }

  /** Можно ли ведущему залить ещё один файл фото-поста. */
  async allowMedia(hostToken: string): Promise<boolean> {
    if (!this.core.room || this.expired() || hostToken !== this.core.room.hostToken) return false;
    const files = Number(this.getMeta('media') ?? 0);
    if (files >= MAX_MEDIA_FILES) return false;
    this.setMeta('media', String(files + 1));
    return true;
  }

  async scrapeStarted(playerId: string, nick: string): Promise<void> {
    this.core.scrapeStarted(playerId, nick);
  }

  async scrapeProfile(playerId: string, nick: string, profile: ScrapeProfile): Promise<void> {
    this.core.scrapeProfile(playerId, nick, profile);
  }

  async scrapeDone(playerId: string, nick: string, outcome: ScrapeOutcome, agent: AgentInfo, played: PlayedPosts): Promise<void> {
    this.core.scrapeDone(playerId, nick, outcome, agent, played);
  }

  async agentChanged(agent: AgentInfo): Promise<void> {
    this.core.agentChanged(agent);
  }

  /** Жива ли комната: агенту, чтобы забыть закрытые. */
  async alive(): Promise<boolean> {
    return !!this.core.room && !this.expired();
  }

  // ─── WebSocket ─────────────────────────────────────────────────

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Нужен WebSocket', { status: 426 });
    }
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment(EMPTY);
    if (!this.core.room || this.expired()) {
      server.send(JSON.stringify({ e: 'room:closed', d: { reason: 'Комната не найдена' } }));
      server.close(CLOSE_ROOM_GONE, 'no room');
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== 'string' || message.length > MAX_MESSAGE) return;
    if (this.core.room && this.expired()) {
      this.expire();
      return;
    }
    this.core.handle(this.wrap(ws), message);
  }

  override async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    this.core.disconnected(this.wrap(ws));
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code, reason);
    } catch {
      // уже закрыт
    }
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    this.core.disconnected(this.wrap(ws));
  }

  override async alarm(): Promise<void> {
    if (!this.core.room) return;
    if (this.expired()) {
      this.expire();
      return;
    }
    const due = this.core.alarmAt();
    if (due !== null && due <= Date.now() + 5) this.core.fireAlarm();
    else if (due !== null) await this.ctx.storage.setAlarm(due);
    else this.scheduleExpiry();
  }

  private openSockets(): WebSocket[] {
    return this.ctx.getWebSockets().filter((ws) => ws.readyState === WebSocket.OPEN);
  }

  private wrap(ws: WebSocket): Connection {
    let conn = this.wrappers.get(ws);
    if (!conn) {
      conn = {
        send: (message) => ws.send(message),
        close: (code, reason) => ws.close(code, reason),
        getData: () => (ws.deserializeAttachment() as ConnectionData | null) ?? EMPTY,
        setData: (data) => ws.serializeAttachment(data),
      };
      this.wrappers.set(ws, conn);
    }
    return conn;
  }

  // ─── Хранение ──────────────────────────────────────────────────

  private getMeta(key: string): string | null {
    const row = this.sql.exec<{ value: string }>('SELECT value FROM meta WHERE key = ?', key).toArray()[0];
    return row?.value ?? null;
  }

  private setMeta(key: string, value: string): void {
    this.sql.exec(
      'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
      key,
      value,
    );
  }

  private load(): void {
    const json = this.getMeta('state');
    if (!json) return;
    const room = JSON.parse(json) as StoredRoom;
    const rows = this.sql.exec<{ player: string; json: string }>('SELECT player, json FROM posts').toArray();
    const posts = new Map(rows.map((r) => [r.player, JSON.parse(r.json) as Post[]]));
    for (const p of room.players) {
      p.posts = posts.get(p.id) ?? [];
      this.savedPosts.set(p.id, p.posts);
    }
    const agent = this.getMeta('agent');
    if (agent) this.core.agent = JSON.parse(agent) as AgentInfo;
    this.core.restore(room);
    this.createdAt = room.createdAt;
  }

  private save(room: StoredRoom): void {
    const ids = new Set(room.players.map((p) => p.id));
    for (const p of room.players) {
      if (this.savedPosts.get(p.id) === p.posts) continue;
      this.sql.exec(
        'INSERT INTO posts (player, json) VALUES (?, ?) ON CONFLICT (player) DO UPDATE SET json = excluded.json',
        p.id,
        JSON.stringify(p.posts),
      );
      this.savedPosts.set(p.id, p.posts);
    }
    for (const id of [...this.savedPosts.keys()]) {
      if (ids.has(id)) continue;
      this.sql.exec('DELETE FROM posts WHERE player = ?', id);
      this.savedPosts.delete(id);
    }
    const state = { ...room, players: room.players.map((p) => ({ ...p, posts: [] })) };
    this.setMeta('state', JSON.stringify(state));
    this.setMeta('agent', JSON.stringify(this.core.agent));
  }

  private erase(): void {
    this.sql.exec('DELETE FROM meta');
    this.sql.exec('DELETE FROM posts');
    this.savedPosts.clear();
    void this.ctx.storage.deleteAlarm();
  }

  private expired(): boolean {
    return this.createdAt > 0 && Date.now() - this.createdAt > ROOM_MAX_AGE_MS;
  }

  private expire(): void {
    for (const ws of this.openSockets()) {
      try {
        ws.send(JSON.stringify({ e: 'room:closed', d: { reason: 'Комната закрылась: прошли сутки' } }));
        ws.close(CLOSE_ROOM_GONE, 'room expired');
      } catch {
        // уже закрыт
      }
    }
    this.erase();
    this.core.room = null;
    this.createdAt = 0;
  }

  /** Без таймера игры будильник стоит на конец жизни комнаты. */
  private scheduleExpiry(): void {
    if (this.createdAt > 0) void this.ctx.storage.setAlarm(this.createdAt + ROOM_MAX_AGE_MS + 1000);
  }
}
