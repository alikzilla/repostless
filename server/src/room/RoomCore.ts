// Комната без транспорта: состояние движка, события участников, таймеры и
// рассылка проекций. На Cloudflare её держит RoomObject, в тестах — память.

import {
  normalizeNick,
  parseWireRequest,
  type HostAction,
  type Post,
  type ScrapeInfo,
  type ScrapeProfile,
  type ScrapeStatus,
  type View,
} from '@repostless/shared';
import { cleanOutcome, cleanProfile } from '../collected.js';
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

/** Итог поиска: от расширения ведущего. */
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
  /** Расширение ведущего нашло посты: сверить с сыгранными и вернуть через `scrapeDone`. */
  collected(playerId: string, nick: string, outcome: ScrapeOutcome): void;
  /** Запомнить показанные посты для других комнат. */
  played(postIds: string[]): void;
  now(): number;
  random(): number;
  randomToken(bytes: number): string;
}

/** Комната в хранилище. */
export interface StoredRoom extends E.Room {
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
  private probeSeq = 0;

  constructor(private readonly ports: RoomPorts) {}

  create(code: string, hostToken: string): void {
    this.room = E.createRoom(code, hostToken, this.ports.now());
    this.afterChange();
  }

  restore(room: StoredRoom): void {
    this.room = E.upgradeRoom(room) as StoredRoom;
    // Кто на связи — решают живые соединения, а не сохранённый флаг.
    const present = new Set(
      this.ports
        .connections()
        .map((c) => c.getData())
        .filter((d) => d.role === 'player' && d.playerId)
        .map((d) => d.playerId!),
    );
    for (const p of this.room.players) p.connected = present.has(p.id);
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
        const profile = cleanProfile(d['profile']);
        this.mutate(() => {
          p.confirmed = true;
          if (profile) p.profile = profile;
        });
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
        p.scrape = { status: 'queued', count: 0 };
        this.afterChange();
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
      case 'collecting':
        this.scrapeStarted(String(action.playerId), String(action.nick));
        return;
      case 'progress':
        this.scrapeProgress(String(action.playerId), String(action.nick), action.reposts, action.likes);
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
      default:
        throw new E.GameError('Неизвестное действие');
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
    this.afterChange();
    return player;
  }

  /** Поиск начался. */
  scrapeStarted(playerId: string, nick: string): void {
    this.updatePlayer(playerId, nick, (p) => {
      p.scrape = { status: 'running', count: 0, reposts: 0, likes: 0, want: { ...this.room!.settings.collect } };
    });
  }

  /** Сколько уже нашлось: видно на пульте, доске и телефоне игрока. */
  scrapeProgress(playerId: string, nick: string, reposts: unknown, likes: unknown): void {
    const now = this.room?.players.find((x) => x.id === playerId)?.scrape;
    if (now?.status !== 'running' || !now.want) return;
    const { want } = now;
    const upTo = (value: unknown, max: number) => (typeof value === 'number' && value > 0 ? Math.min(max, Math.trunc(value)) : 0);
    const found = { reposts: upTo(reposts, want.reposts), likes: upTo(likes, want.likes) };
    // Ничего нового: не сохраняем и не рассылаем.
    if (found.reposts === now.reposts && found.likes === now.likes) return;
    this.updatePlayer(playerId, nick, (p) => {
      p.scrape = { ...now, ...found, count: found.reposts + found.likes };
    });
  }

  /** Поиск закончен. */
  scrapeDone(playerId: string, nick: string, outcome: ScrapeOutcome, played?: PlayedPosts): void {
    if (this.room && played) {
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

  private updatePlayer(id: string, nick: string, fn: (p: E.Player) => void): void {
    const room = this.room;
    const p = room?.players.find((x) => x.id === id);
    // Игрок мог уйти или игра уже началась: посты после старта не меняем.
    if (!room || !p || p.nick !== nick) return;
    if (room.phase !== 'lobby' && p.scrape.status !== 'queued' && p.scrape.status !== 'running') return;
    fn(p);
    this.afterChange();
  }

  // ─── Таймеры, рассылка ──────────────────────────────────

  mutate(fn: (room: StoredRoom, now: number) => void): void {
    if (!this.room) return;
    fn(this.room, this.ports.now());
    this.afterChange();
  }

  /** Сработал будильник: таймер раунда. */
  fireAlarm(): void {
    if (!this.room) return;
    E.tick(this.room, this.ports.now());
    this.afterChange();
  }

  /** Когда разбудить комнату. */
  alarmAt(): number | null {
    return this.room ? E.nextWake(this.room) : null;
  }

  afterChange(): void {
    if (!this.room) return;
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
    this.ports.played(fresh);
  }

  private viewFor(data: ConnectionData): View | null {
    const room = this.room;
    if (!room) return null;
    if (data.role === 'board') return boardView(room);
    if (data.role === 'host') return hostView(room);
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
