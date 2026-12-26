// Комната без транспорта: состояние движка, события участников, таймеры, боты и
// рассылка проекций. На Cloudflare её держит RoomObject, в тестах — память.

import {
  normalizeNick,
  parseWireRequest,
  type AgentInfo,
  type HostAction,
  type Post,
  type ScrapeInfo,
  type ScrapeProfile,
  type ScrapeStatus,
  type View,
} from '@rg/shared';
import { cleanOutcome } from '../collected.js';
import * as E from '../engine.js';
import { boardView, hostView, playerView } from '../projections.js';
import { adjustVoteTime, RTT_SAMPLES, rttOf } from '../timing.js';

export type Role = 'host' | 'board' | 'player';

/** Что известно о соединении: переживает засыпание объекта. */
export interface ConnectionData {
  role: Role | null;
  playerId: string | null;
  /** Незакрытые замеры пинга: метка → когда сервер ответил на `clock:ping`. */
  probes?: Record<string, number>;
  /** Последние замеры пинга до этого соединения, мс. */
  rtts?: number[];
}

/** Сколько незакрытых замеров держим: телефон, который не отвечает, не раздувает память. */
const MAX_PENDING_PROBES = 4;

export interface Connection {
  send(message: string): void;
  close(code: number, reason: string): void;
  getData(): ConnectionData;
  setData(data: ConnectionData): void;
}

export interface ScrapeRequest {
  playerId: string;
  nick: string;
}

/** Итог поиска: от расширения ведущего или демо-агента. */
export interface ScrapeOutcome {
  status: Exclude<ScrapeStatus, 'queued' | 'running'>;
  posts: Post[];
  profile?: ScrapeProfile;
  error?: string;
  sources?: { reposts?: ScrapeStatus; likes?: ScrapeStatus };
}

export interface RoomPorts {
  connections(): Connection[];
  /** Сохранить комнату. Зовётся после каждого изменения. */
  save(room: E.Room): void;
  /** Разбудить комнату в этот момент (null — будить не нужно). */
  setAlarm(at: number | null): void;
  /** Отдать поиск демо-агенту, если он есть. Ответ придёт через `scrapeStarted` / `scrapeDone`. */
  scrape(request: ScrapeRequest): void;
  /** Расширение ведущего нашло посты: сверить с сыгранными и вернуть через `scrapeDone`. */
  collected(playerId: string, nick: string, outcome: ScrapeOutcome): void;
  /** Запомнить показанные посты для других комнат. */
  played(postIds: string[]): void;
  now(): number;
  random(): number;
  randomToken(bytes: number): string;
}

/** Комната с ботами (демо) и временем их голосов в текущем раунде. */
export interface StoredRoom extends E.Room {
  /** Ноутбук ведущего в демо-режиме: можно добавить ботов. */
  mock?: boolean;
  /** Когда бот проголосует: `<раунд>:<бот>` → время. */
  botDue?: Record<string, number>;
  /** Сколько постов из `used` уже отдано в общую память сыгранного. */
  reportedPlayed?: number;
}

/** Какие из найденных постов уже играли в других комнатах. */
export interface PlayedPosts {
  /** За последние сутки: не повторяем. */
  recent: string[];
  /** Раньше: только если новых не хватает. */
  before: string[];
}

type Ack = (result: unknown) => void;

export const MAX_PLAYERS = 8;

/** Итог поиска для карточки игрока: сколько репостов, сколько лайков, что закрыто. */
export function scrapeInfo(res: ScrapeOutcome, posts: Post[]): ScrapeInfo {
  const likes = posts.filter((p) => E.kindOf(p) === 'like').length;
  const info: ScrapeInfo = { status: res.status, count: posts.length, reposts: posts.length - likes, likes };
  if (res.sources?.likes && res.sources.likes !== 'ok' && res.sources.likes !== 'empty') info.likesHidden = true;
  if (res.sources?.reposts && res.sources.reposts !== 'ok' && res.sources.reposts !== 'empty') info.repostsHidden = true;
  if (res.sources?.reposts === 'login') info.repostsNeedLogin = true;
  if (res.error) info.error = res.error;
  return info;
}

const EMPTY: ConnectionData = { role: null, playerId: null };

export class RoomCore {
  room: StoredRoom | null = null;
  /** Последнее, что известно о ноутбуке ведущего. */
  agent: AgentInfo = { online: false, mock: false };
  private probeSeq = 0;

  constructor(private readonly ports: RoomPorts) {}

  create(code: string, hostToken: string, agent: AgentInfo): void {
    this.agent = agent;
    this.room = { ...E.createRoom(code, hostToken, this.ports.now()), mock: agent.mock, botDue: {} };
    this.afterChange();
  }

  restore(room: StoredRoom): void {
    this.room = E.upgradeRoom(room) as StoredRoom;
    this.room.botDue ??= {};
    // Кто на связи — решают живые соединения, а не сохранённый флаг.
    const present = new Set(
      this.ports
        .connections()
        .map((c) => c.getData())
        .filter((d) => d.role === 'player' && d.playerId)
        .map((d) => d.playerId!),
    );
    for (const p of this.room.players) p.connected = !!p.bot || present.has(p.id);
  }

  // ─── Входящие сообщения ──────────────────────────────────────

  handle(conn: Connection, raw: string): void {
    const req = parseWireRequest(raw);
    if (!req) return;
    const ack: Ack | null =
      req.i !== undefined ? (r) => conn.send(JSON.stringify({ a: req.i, r })) : null;
    const d = (req.d ?? {}) as Record<string, unknown>;

    if (req.e === 'clock:ping') {
      const now = this.ports.now();
      const probe = `${now}-${++this.probeSeq}`;
      const data = conn.getData();
      const probes = { ...(data.probes ?? {}), [probe]: now };
      const keys = Object.keys(probes);
      for (const k of keys.slice(0, Math.max(0, keys.length - MAX_PENDING_PROBES))) delete probes[k];
      conn.setData({ ...data, probes });
      ack?.({ t: now, probe });
      return;
    }
    if (req.e === 'clock:probe') {
      const data = conn.getData();
      const probe = String(d['probe'] ?? '');
      const sentAt = data.probes?.[probe];
      if (sentAt === undefined) return;
      const { [probe]: _done, ...probes } = data.probes!;
      const rtts = [...(data.rtts ?? []), this.ports.now() - sentAt].slice(-RTT_SAMPLES);
      conn.setData({ ...data, probes, rtts });
      return;
    }

    try {
      const data = this.dispatch(conn, req.e, d);
      ack?.({ ok: true, data: data ?? null });
    } catch (e) {
      if (!(e instanceof E.GameError)) console.error('[room]', e);
      ack?.({ ok: false, error: e instanceof E.GameError ? e.message : 'Ошибка сервера' });
    }
  }

  private requireRoom(code: unknown): StoredRoom {
    const room = this.room;
    if (!room || typeof code !== 'string' || code.trim().toUpperCase() !== room.code) throw new E.GameError('Комната не найдена');
    return room;
  }

  private dispatch(conn: Connection, event: string, d: Record<string, unknown>): unknown {
    switch (event) {
      case 'host:attach': {
        const room = this.requireRoom(d['code']);
        if (d['hostToken'] !== room.hostToken) throw new E.GameError('Нет доступа ведущего');
        conn.setData({ ...conn.getData(), role: 'host', playerId: null });
        this.sendView(conn);
        return null;
      }
      case 'host:action': {
        const room = this.requireRoom(d['code']);
        if (d['hostToken'] !== room.hostToken) throw new E.GameError('Нет доступа ведущего');
        this.hostAction(d['action'] as HostAction);
        return null;
      }
      case 'board:attach': {
        this.requireRoom(d['code']);
        conn.setData({ ...conn.getData(), role: 'board', playerId: null });
        this.sendView(conn);
        return null;
      }
      case 'board:playing': {
        const room = this.requireRoom(d['code']);
        if (room.round?.index !== d['index']) return null;
        this.mutate((r, now) => E.openVote(r, now));
        return null;
      }
      case 'board:videoLeft': {
        const room = this.requireRoom(d['code']);
        const { role, playerId } = conn.getData();
        const watcher = role === 'board' ? E.BOARD_WATCHER : role === 'player' ? playerId : null;
        if (!watcher || !E.setVideoLeft(room, watcher, d['postId'], d['leftMs'], this.ports.now())) return null;
        // Это подсказка только для пульта: остальным экранам рассылать нечего.
        this.ports.save(room);
        for (const c of this.ports.connections()) if (c.getData().role === 'host') this.sendView(c);
        return null;
      }
      case 'player:join': {
        this.requireRoom(d['code']);
        const p = this.join(String(d['name'] ?? ''), String(d['nick'] ?? ''), d['confirmed'] === true);
        this.bindPlayer(conn, p.id);
        return { playerId: p.id, token: p.token };
      }
      case 'player:rejoin': {
        const room = this.requireRoom(d['code']);
        const p = room.players.find((x) => x.token === d['token']);
        if (!p) throw new E.GameError('Игрок не найден');
        this.bindPlayer(conn, p.id);
        return { playerId: p.id };
      }
      case 'player:confirm': {
        const p = this.playerByToken(d);
        this.mutate(() => (p.confirmed = true));
        return null;
      }
      case 'player:changeNick': {
        const room = this.requireRoom(d['code']);
        const p = this.playerByToken(d);
        if (room.phase !== 'lobby') throw new E.GameError('Ник меняется только в лобби');
        const nick = normalizeNick(String(d['nick'] ?? ''));
        if (!nick) throw new E.GameError('Введите TikTok-ник');
        p.nick = nick;
        p.profile = null;
        p.confirmed = false;
        p.posts = [];
        this.scrape(p.id);
        return null;
      }
      case 'player:vote': {
        const room = this.requireRoom(d['code']);
        const p = room.players.find((x) => x.token === d['token']);
        if (!p) throw new E.GameError('Игрок не найден');
        const targetId = String(d['targetId'] ?? '');
        const rttMs = rttOf(conn.getData().rtts ?? []);
        const reactionMs = d['reactionMs'] as number | null | undefined;
        this.mutate((r, now) => {
          const openedAt = r.round?.voteOpenAt;
          // Голосование ещё не открыто или пауза — ошибку даст движок.
          if (openedAt === null || openedAt === undefined) return E.vote(r, p.id, targetId, now, now);
          const at = adjustVoteTime({ reactionMs, openedAt, receivedAt: now, rttMs });
          if (at === 'early') throw new E.GameError('Голосование ещё не открыто');
          E.vote(r, p.id, targetId, at, now);
        });
        return null;
      }
      default:
        throw new E.GameError('Неизвестное действие');
    }
  }

  private playerByToken(d: Record<string, unknown>): E.Player {
    const room = this.requireRoom(d['code']);
    const p = room.players.find((x) => x.token === d['token']);
    if (!p) throw new E.GameError('Игрок не найден');
    return p;
  }

  private bindPlayer(conn: Connection, playerId: string): void {
    const before = conn.getData();
    conn.setData({ ...before, role: 'player', playerId });
    // Соединение раньше принадлежало другому игроку: тот, возможно, отвалился.
    if (before.role === 'player' && before.playerId && before.playerId !== playerId) this.markGone(before.playerId);
    this.mutate((room, now) => E.setConnected(room, playerId, true, now));
  }

  /** Соединение закрылось. */
  disconnected(conn: Connection): void {
    const data = conn.getData();
    conn.setData(EMPTY);
    if (data.role === 'player' && data.playerId) this.markGone(data.playerId);
  }

  private markGone(playerId: string): void {
    // Другая вкладка того же игрока ещё на связи: он не отвалился.
    const still = this.ports.connections().some((c) => {
      const d = c.getData();
      return d.role === 'player' && d.playerId === playerId;
    });
    if (still || !this.room) return;
    this.mutate((room, now) => E.setConnected(room, playerId, false, now));
  }

  // ─── Ведущий ─────────────────────────────────────────────────

  hostAction(action: HostAction): void {
    const room = this.room!;
    const now = this.ports.now();
    switch (action?.type) {
      case 'settings':
        E.updateSettings(room, action.settings ?? {});
        break;
      case 'includeFew': {
        const p = room.players.find((x) => x.id === action.playerId);
        if (p) p.includeFew = !!action.include;
        break;
      }
      case 'kick':
        if (room.phase !== 'lobby') throw new E.GameError('Убрать игрока можно только в лобби');
        room.players = room.players.filter((p) => p.id !== action.playerId);
        for (const c of this.ports.connections()) {
          const d = c.getData();
          if (d.role === 'player' && d.playerId === action.playerId) {
            c.send(JSON.stringify({ e: 'kicked', d: null }));
            c.setData(EMPTY);
          }
        }
        break;
      case 'retryScrape':
        if (room.phase !== 'lobby') throw new E.GameError('Только в лобби');
        this.scrape(action.playerId);
        return;
      case 'collecting':
        this.scrapeStarted(String(action.playerId), String(action.nick));
        return;
      case 'collected':
        this.ports.collected(String(action.playerId), String(action.nick), cleanOutcome(action.outcome));
        return;
      case 'start':
        E.startGame(room, now, () => this.ports.random());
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
      default:
        throw new E.GameError('Неизвестное действие');
    }
    this.afterChange();
  }

  private addBots(): void {
    const room = this.room!;
    if (!room.mock) throw new E.GameError('Тестовые игроки есть только в демо-режиме ноутбука');
    if (room.phase !== 'lobby') throw new E.GameError('Только в лобби');
    const names = ['Аня', 'Боря', 'Вика', 'Гоша', 'Даша'];
    let added = 0;
    for (const name of names) {
      if (added >= 3 || room.players.length >= MAX_PLAYERS) break;
      if (room.players.some((p) => p.name === name)) continue;
      const p = this.join(name, `bot_${name}`, true);
      p.bot = true;
      p.connected = true;
      added++;
    }
    this.afterChange();
  }

  // ─── Игроки и поиск постов ────────────────────────────────────

  join(name: string, rawNick: string, confirmed = false): E.Player {
    const cleanName = name.trim().slice(0, 24);
    const nick = normalizeNick(rawNick);
    if (!cleanName) throw new E.GameError('Введите имя');
    if (!nick) throw new E.GameError('Введите TikTok-ник');
    const room = this.room!;
    const sameName = room.players.find((p) => p.name.toLowerCase() === cleanName.toLowerCase());
    if (sameName) {
      // Возврат по имени: человек потерял токен (другой браузер, очищенный localStorage).
      if (!sameName.connected && sameName.nick === nick) {
        if (confirmed) sameName.confirmed = true;
        return sameName;
      }
      throw new E.GameError('Такое имя уже занято');
    }
    if (room.phase !== 'lobby') throw new E.GameError('Игра уже началась');
    if (room.players.length >= MAX_PLAYERS) throw new E.GameError(`Комната заполнена (${MAX_PLAYERS} игроков)`);
    const player: E.Player = {
      id: this.ports.randomToken(4),
      token: this.ports.randomToken(16),
      name: cleanName,
      nick,
      connected: false,
      score: 0,
      scrape: { status: 'queued', count: 0 },
      posts: [],
      includeFew: true,
      joinedAt: this.ports.now(),
      profile: null,
      confirmed,
    };
    room.players.push(player);
    this.scrape(player.id);
    return player;
  }

  private scrape(playerId: string): void {
    const p = this.room!.players.find((x) => x.id === playerId);
    if (!p) return;
    p.scrape = { status: 'queued', count: 0 };
    this.afterChange();
    this.ports.scrape({ playerId, nick: p.nick });
  }

  /** Поиск начался. */
  scrapeStarted(playerId: string, nick: string): void {
    this.updatePlayer(playerId, nick, (p) => (p.scrape = { status: 'running', count: 0 }));
  }

  /** Скрапер узнал профиль игрока (имя и аватар): карточка «Это вы?». */
  scrapeProfile(playerId: string, nick: string, profile: ScrapeProfile): void {
    if (this.room?.phase !== 'lobby') return;
    this.updatePlayer(playerId, nick, (p) => (p.profile = profile));
  }

  /** Поиск закончен. */
  scrapeDone(playerId: string, nick: string, outcome: ScrapeOutcome, agent: AgentInfo, played?: PlayedPosts): void {
    this.agent = agent;
    if (this.room) this.room.mock = agent.mock;
    // В демо набор постов маленький и всегда один: там повторы между комнатами нормальны.
    if (this.room && played && !agent.mock) {
      const add = (list: string[], ids: string[]) => [...new Set([...list, ...ids])];
      this.room.playedRecently = add(this.room.playedRecently, played.recent);
      this.room.playedBefore = add(this.room.playedBefore, played.before);
    }
    this.updatePlayer(playerId, nick, (p) => {
      p.posts = outcome.status === 'ok' ? outcome.posts : [];
      p.scrape = scrapeInfo(outcome, p.posts);
      if (outcome.profile) p.profile = outcome.profile;
      else if (outcome.status === 'not_found') p.profile = null;
    });
  }

  /** Ноутбук подключился или отвалился: ведущему показываем сразу. */
  agentChanged(agent: AgentInfo): void {
    this.agent = agent;
    if (this.room) this.room.mock = agent.mock;
    this.broadcast();
  }

  private updatePlayer(id: string, nick: string, fn: (p: E.Player) => void): void {
    const room = this.room;
    const p = room?.players.find((x) => x.id === id);
    // Игрок мог уйти или игра уже началась: посты после старта не меняем.
    if (!room || !p || p.nick !== nick) return;
    if (room.phase !== 'lobby' && p.scrape.status !== 'queued' && p.scrape.status !== 'running') return;
    fn(p);
    this.afterChange();
  }

  // ─── Таймеры, боты, рассылка ──────────────────────────────────

  mutate(fn: (room: StoredRoom, now: number) => void): void {
    if (!this.room) return;
    fn(this.room, this.ports.now());
    this.afterChange();
  }

  /** Сработал будильник: таймер раунда и голоса ботов. */
  fireAlarm(): void {
    const room = this.room;
    if (!room) return;
    const now = this.ports.now();
    E.tick(room, now);
    const r = room.round;
    if (room.phase === 'round' && r && r.voteOpenAt !== null && r.pausedRemaining === null) {
      for (const [key, at] of Object.entries(room.botDue ?? {})) {
        if (at > now) continue;
        delete room.botDue![key];
        const [index, botId] = key.split(':');
        if (Number(index) !== r.index || !botId || r.votes[botId] || room.phase !== 'round') continue;
        const targets = room.players.filter((p) => p.id !== botId);
        const target = targets[Math.floor(this.ports.random() * targets.length)];
        if (!target) continue;
        try {
          E.vote(room, botId, target.id, now, now);
        } catch {
          /* голосование уже закрыто */
        }
      }
    }
    this.afterChange();
  }

  /** Когда разбудить комнату: таймер раунда или ближайший голос бота. */
  alarmAt(): number | null {
    const room = this.room;
    if (!room) return null;
    const times: number[] = [];
    const wake = E.nextWake(room);
    if (wake !== null) times.push(wake);
    const r = room.round;
    if (room.phase === 'round' && r && r.voteOpenAt !== null && r.pausedRemaining === null)
      times.push(...Object.values(room.botDue ?? {}));
    return times.length ? Math.min(...times) : null;
  }

  /** Боты голосуют сами через 2–12 секунд после открытия голосования. */
  private planBots(): void {
    const room = this.room!;
    const r = room.round;
    room.botDue ??= {};
    if (room.phase !== 'round' || !r) {
      room.botDue = {};
      return;
    }
    // Голоса прошлых раундов больше не нужны.
    for (const key of Object.keys(room.botDue)) if (!key.startsWith(`${r.index}:`)) delete room.botDue[key];
    if (r.voteOpenAt === null) return;
    for (const bot of room.players.filter((p) => p.bot && !r.votes[p.id])) {
      const key = `${r.index}:${bot.id}`;
      if (room.botDue[key] === undefined) room.botDue[key] = r.voteOpenAt + 2000 + this.ports.random() * 10_000;
    }
  }

  afterChange(): void {
    if (!this.room) return;
    this.planBots();
    this.reportPlayed(this.room);
    this.ports.save(this.room);
    this.ports.setAlarm(this.alarmAt());
    this.broadcast();
  }

  /** Новые показанные посты — в общую память, чтобы не повторить их в другой комнате. */
  private reportPlayed(room: StoredRoom): void {
    const fresh = room.used.slice(room.reportedPlayed ?? 0);
    if (!fresh.length) return;
    room.reportedPlayed = room.used.length;
    if (!room.mock) this.ports.played(fresh);
  }

  private viewFor(data: ConnectionData): View | null {
    const room = this.room;
    if (!room) return null;
    if (data.role === 'board') return boardView(room);
    if (data.role === 'host') return hostView(room, this.agent);
    if (data.role === 'player' && data.playerId) return playerView(room, data.playerId);
    return null;
  }

  private sendView(conn: Connection): void {
    const v = this.viewFor(conn.getData());
    if (v) conn.send(JSON.stringify({ e: 'view', d: v }));
  }

  broadcast(): void {
    // Одна проекция на роль (и на игрока), а не на каждое соединение.
    const cache = new Map<string, string | null>();
    for (const conn of this.ports.connections()) {
      const data = conn.getData();
      const key = `${data.role}:${data.playerId ?? ''}`;
      if (!cache.has(key)) {
        const v = this.viewFor(data);
        cache.set(key, v ? JSON.stringify({ e: 'view', d: v }) : null);
      }
      const msg = cache.get(key);
      if (msg) {
        try {
          conn.send(msg);
        } catch {
          /* соединение уже закрыто */
        }
      }
    }
  }
}
