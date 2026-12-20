// Комнаты: состояние движка + таймеры + автосохранение + рассылка проекций.

import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import type { HostAction, Post, ScrapeInfo, View } from '@rg/shared';
import { normalizeNick } from '@rg/shared';
import * as E from './engine.js';
import { boardView, hostView, playerView } from './projections.js';
import type { ScrapeResult, ScrapeService } from './scraper.js';

export interface Outbox {
  toBoard(code: string, v: View): void;
  toHost(code: string, v: View): void;
  toPlayer(code: string, playerId: string, v: View): void;
}

const ROOM_TTL_MS = 24 * 60 * 60 * 1000;

function roomCode(taken: Set<string>): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  for (;;) {
    const bytes = randomBytes(4);
    const code = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
    if (!taken.has(code)) return code;
  }
}

/** Итог поиска для карточки игрока: сколько репостов, сколько лайков, что закрыто. */
export function scrapeInfo(res: ScrapeResult, posts: Post[]): ScrapeInfo {
  const likes = posts.filter((p) => E.kindOf(p) === 'like').length;
  const info: ScrapeInfo = { status: res.status, count: posts.length, reposts: posts.length - likes, likes };
  if (res.sources?.likes && res.sources.likes !== 'ok' && res.sources.likes !== 'empty') info.likesHidden = true;
  if (res.sources?.reposts && res.sources.reposts !== 'ok' && res.sources.reposts !== 'empty') info.repostsHidden = true;
  if (res.error) info.error = res.error;
  return info;
}

export class RoomRuntime {
  private timer: NodeJS.Timeout | null = null;
  private saveTimer: NodeJS.Timeout | null = null;

  constructor(
    public room: E.Room,
    private mgr: RoomManager,
  ) {}

  /** Применить изменение, перепланировать таймер, сохранить и разослать. */
  mutate(fn: (room: E.Room, now: number) => void): void {
    fn(this.room, Date.now());
    this.afterChange();
  }

  afterChange(): void {
    this.schedule();
    this.botsVote();
    this.scheduleSave();
    this.broadcast();
  }

  private schedule() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const at = E.nextWake(this.room);
    if (at === null) return;
    this.timer = setTimeout(() => this.mutate((r, now) => E.tick(r, now)), Math.max(0, at - Date.now()) + 5);
  }

  private scheduleSave() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.mgr.save(this.room);
    }, 300);
  }

  broadcast(): void {
    const { outbox } = this.mgr;
    outbox.toBoard(this.room.code, boardView(this.room));
    outbox.toHost(this.room.code, hostView(this.room, this.mgr.mock));
    for (const p of this.room.players) {
      const v = playerView(this.room, p.id);
      if (v) outbox.toPlayer(this.room.code, p.id, v);
    }
  }

  private botTimers = new Set<string>();

  /** Тестовые игроки голосуют сами через 2–12 секунд после открытия голосования. */
  private botsVote() {
    const room = this.room;
    const r = room.round;
    if (room.phase !== 'round' || !r || r.voteOpenAt === null || r.pausedRemaining !== null) return;
    for (const bot of room.players.filter((p) => p.bot && !r.votes[p.id])) {
      const key = `${r.index}:${bot.id}`;
      if (this.botTimers.has(key)) continue;
      this.botTimers.add(key);
      setTimeout(() => {
        const cur = this.room.round;
        if (this.room.phase !== 'round' || !cur || cur.index !== r.index || cur.votes[bot.id] || cur.pausedRemaining !== null) return;
        const targets = this.room.players.filter((p) => p.id !== bot.id);
        const target = targets[Math.floor(Math.random() * targets.length)];
        if (!target) return;
        try {
          this.mutate((rm, now) => E.vote(rm, bot.id, target.id, now, now));
        } catch {
          /* голосование уже закрыто */
        }
      }, 2000 + Math.random() * 10_000);
    }
  }

  addBots(): void {
    if (!this.mgr.mock) throw new E.GameError('Тестовые игроки есть только в режиме заглушки');
    if (this.room.phase !== 'lobby') throw new E.GameError('Только в лобби');
    const names = ['Аня', 'Боря', 'Вика', 'Гоша', 'Даша'];
    let added = 0;
    for (const name of names) {
      if (added >= 3 || this.room.players.length >= 8) break;
      if (this.room.players.some((p) => p.name === name)) continue;
      const p = this.join(name, `bot_${name}`);
      p.bot = true;
      p.connected = true;
      added++;
    }
    this.afterChange();
  }

  dispose() {
    if (this.timer) clearTimeout(this.timer);
    if (this.saveTimer) clearTimeout(this.saveTimer);
  }

  // ─── Игроки ──────────────────────────────────────────────────

  join(name: string, rawNick: string): E.Player {
    const cleanName = name.trim().slice(0, 24);
    const nick = normalizeNick(rawNick);
    if (!cleanName) throw new E.GameError('Введите имя');
    if (!nick) throw new E.GameError('Введите TikTok-ник');
    const room = this.room;
    const sameName = room.players.find((p) => p.name.toLowerCase() === cleanName.toLowerCase());
    if (sameName) {
      // Возврат по имени: человек потерял токен (другой браузер, очищенный localStorage).
      if (!sameName.connected && sameName.nick === nick) return sameName;
      throw new E.GameError('Такое имя уже занято');
    }
    if (room.phase !== 'lobby') throw new E.GameError('Игра уже началась');
    if (room.players.length >= 8) throw new E.GameError('Комната заполнена (8 игроков)');
    const player: E.Player = {
      id: randomUUID().slice(0, 8),
      token: randomBytes(16).toString('hex'),
      name: cleanName,
      nick,
      connected: false,
      score: 0,
      scrape: { status: 'queued', count: 0 },
      posts: [],
      includeFew: true,
      joinedAt: Date.now(),
    };
    room.players.push(player);
    this.afterChange();
    this.scrape(player.id, {});
    return player;
  }

  scrape(playerId: string, opts: { fresh?: boolean; headful?: boolean }): void {
    const p = this.room.players.find((x) => x.id === playerId);
    if (!p) return;
    const nick = p.nick;
    p.scrape = { status: 'queued', count: 0 };
    this.afterChange();
    void this.mgr.scraper
      .get(nick, {
        ...opts,
        onStart: () => this.updatePlayer(playerId, nick, (pl) => (pl.scrape = { status: 'running', count: 0 })),
      })
      .then((res) =>
        this.updatePlayer(playerId, nick, (pl) => {
          pl.posts = res.status === 'ok' ? res.posts : [];
          pl.scrape = scrapeInfo(res, pl.posts);
        }),
      )
      .catch((e: unknown) =>
        this.updatePlayer(playerId, nick, (pl) => (pl.scrape = { status: 'error', count: 0, error: String(e) })),
      );
  }

  private updatePlayer(id: string, nick: string, fn: (p: E.Player) => void) {
    const p = this.room.players.find((x) => x.id === id);
    // Игрок мог уйти или игра уже началась: посты после старта не меняем.
    if (!p || p.nick !== nick) return;
    if (this.room.phase !== 'lobby' && p.scrape.status !== 'queued' && p.scrape.status !== 'running') return;
    fn(p);
    this.afterChange();
  }

  hostAction(action: HostAction): void {
    const room = this.room;
    const now = Date.now();
    switch (action.type) {
      case 'settings':
        E.updateSettings(room, action.settings);
        break;
      case 'includeFew': {
        const p = room.players.find((x) => x.id === action.playerId);
        if (p) p.includeFew = action.include;
        break;
      }
      case 'kick':
        if (room.phase !== 'lobby') throw new E.GameError('Убрать игрока можно только в лобби');
        room.players = room.players.filter((p) => p.id !== action.playerId);
        this.mgr.kicked(room.code, action.playerId);
        break;
      case 'retryScrape':
        if (room.phase !== 'lobby') throw new E.GameError('Только в лобби');
        this.scrape(action.playerId, { fresh: action.fresh, headful: action.headful });
        return;
      case 'start':
        E.startGame(room, now, Math.random);
        break;
      case 'next':
        if (room.phase === 'round') E.reveal(room, now);
        else E.next(room, now);
        break;
      case 'revealNow':
        E.reveal(room, now);
        break;
      case 'pause':
        E.togglePause(room, now);
        break;
      case 'skip':
        E.skip(room, now);
        break;
      case 'end':
        E.endGame(room);
        break;
      case 'playAgain':
        E.playAgain(room);
        break;
      case 'addBots':
        this.addBots();
        return;
    }
    this.afterChange();
  }
}

export class RoomManager {
  rooms = new Map<string, RoomRuntime>();

  constructor(
    public outbox: Outbox & { kick(code: string, playerId: string): void },
    public scraper: ScrapeService,
    private dir: string,
    public mock = false,
  ) {}

  create(): RoomRuntime {
    const code = roomCode(new Set(this.rooms.keys()));
    const rt = new RoomRuntime(E.createRoom(code, randomBytes(16).toString('hex'), Date.now()), this);
    this.rooms.set(code, rt);
    rt.afterChange();
    return rt;
  }

  get(code: string): RoomRuntime {
    const rt = this.rooms.get(code.trim().toUpperCase());
    if (!rt) throw new E.GameError('Комната не найдена');
    return rt;
  }

  kicked(code: string, playerId: string) {
    this.outbox.kick(code, playerId);
  }

  async save(room: E.Room) {
    await mkdir(this.dir, { recursive: true });
    const file = path.join(this.dir, `${room.code}.json`);
    await writeFile(file + '.tmp', JSON.stringify(room));
    const { rename } = await import('node:fs/promises');
    await rename(file + '.tmp', file);
  }

  /** Восстановить комнаты после перезапуска сервера. */
  async load() {
    let files: string[] = [];
    try {
      files = await readdir(this.dir);
    } catch {
      return;
    }
    for (const f of files.filter((x) => x.endsWith('.json'))) {
      const file = path.join(this.dir, f);
      try {
        const room = E.upgradeRoom(JSON.parse(await readFile(file, 'utf8')) as E.Room);
        if (Date.now() - room.createdAt > ROOM_TTL_MS) {
          await rm(file, { force: true });
          continue;
        }
        for (const p of room.players) p.connected = !!p.bot;
        const rt = new RoomRuntime(room, this);
        this.rooms.set(room.code, rt);
        // Прерванный скрап перезапускаем.
        for (const p of room.players)
          if (room.phase === 'lobby' && (p.scrape.status === 'queued' || p.scrape.status === 'running')) rt.scrape(p.id, {});
        rt.afterChange();
        console.log(`[rooms] восстановлена комната ${room.code} (${room.phase}, игроков: ${room.players.length})`);
      } catch (e) {
        console.warn(`[rooms] не удалось прочитать ${f}:`, e);
      }
    }
  }
}
