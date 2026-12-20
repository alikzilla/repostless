// Игровой движок: чистые функции над состоянием комнаты. Время и случайность приходят снаружи.

import {
  DEFAULT_SETTINGS,
  PER_PLAYER_RANGE,
  TIMER_RANGE,
  type Phase,
  type Post,
  type PostKind,
  type ScrapeInfo,
  type Settings,
  type SourceMode,
} from '@rg/shared';

export interface Player {
  id: string;
  token: string;
  name: string;
  nick: string;
  connected: boolean;
  score: number;
  scrape: ScrapeInfo;
  /** Посты игрока: живут только на сервере, на клиент не уходят. */
  posts: Post[];
  includeFew: boolean;
  joinedAt: number;
  /** Тестовый игрок заглушки: голосует сам. */
  bot?: boolean;
}

export interface PoolItem {
  post: Post;
  ownerId: string;
}

export interface Vote {
  targetId: string;
  /** Момент нажатия по серверным часам, уже обрезанный окном голосования. */
  at: number;
}

export interface Round {
  index: number;
  startedAt: number;
  /** Голосование откроется не позже этого момента, даже если доска молчит. */
  openFallbackAt: number;
  voteOpenAt: number | null;
  deadline: number | null;
  pausedRemaining: number | null;
  votes: Record<string, Vote>;
  revealed: boolean;
  gains: Record<string, number>;
}

export interface Room {
  code: string;
  hostToken: string;
  createdAt: number;
  phase: Phase;
  settings: Settings;
  players: Player[];
  pool: PoolItem[];
  round: Round | null;
  /** Номер партии в комнате: «Играть ещё раз» увеличивает. */
  gameNo: number;
  /** id постов, уже показанных в этой комнате: в следующих партиях не повторяются. */
  used: string[];
}

export const OPEN_FALLBACK_MS = 3000;
export const OWNER_BONUS = 250;

export type Rng = () => number;

export class GameError extends Error {}

export function createRoom(code: string, hostToken: string, now: number): Room {
  return {
    code,
    hostToken,
    createdAt: now,
    phase: 'lobby',
    settings: { ...DEFAULT_SETTINGS },
    players: [],
    pool: [],
    round: null,
    gameNo: 1,
    used: [],
  };
}

/** Комнаты, сохранённые до появления повторных партий и лайков. */
export function upgradeRoom(room: Room): Room {
  room.gameNo ??= 1;
  room.used ??= [];
  room.settings.source ??= 'both';
  return room;
}

export const kindOf = (post: Post): PostKind => post.kind ?? 'repost';

const SOURCE_KINDS: Record<SourceMode, PostKind[]> = { reposts: ['repost'], likes: ['like'], both: ['repost', 'like'] };

export function sourceAllows(source: SourceMode, post: Post): boolean {
  return SOURCE_KINDS[source].includes(kindOf(post));
}

const clamp = (n: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, Math.round(n)));

export function updateSettings(room: Room, patch: Partial<Settings>): void {
  if (room.phase !== 'lobby') throw new GameError('Настройки меняются только в лобби');
  if (patch.perPlayer !== undefined) room.settings.perPlayer = clamp(patch.perPlayer, PER_PLAYER_RANGE);
  if (patch.timerSec !== undefined) room.settings.timerSec = clamp(patch.timerSec, TIMER_RANGE);
  if (patch.source !== undefined) {
    if (!(patch.source in SOURCE_KINDS)) throw new GameError('Неизвестный режим');
    room.settings.source = patch.source;
  }
}

export interface PoolOptions {
  source?: SourceMode;
  /** Уже показанные посты: в пул не берём. */
  used?: ReadonlySet<string>;
}

/** Посты игрока, которые подходят под режим и ещё не показывались. */
export function playablePosts(p: Player, opts: PoolOptions = {}): Post[] {
  const source = opts.source ?? 'both';
  const ok = p.posts.filter((post) => sourceAllows(source, post) && !opts.used?.has(post.id));
  if (source !== 'both') return ok;
  // Всё вместе: чередуем репост и лайк, иначе первые k окажутся одними репостами.
  const reposts = ok.filter((post) => kindOf(post) === 'repost');
  const likes = ok.filter((post) => kindOf(post) === 'like');
  const out: Post[] = [];
  for (let i = 0; i < Math.max(reposts.length, likes.length); i++) {
    if (reposts[i]) out.push(reposts[i]!);
    if (likes[i]) out.push(likes[i]!);
  }
  return out;
}

export function poolOptions(room: Room): PoolOptions {
  return { source: room.settings.source, used: new Set(room.used) };
}

// ─── Пул ───────────────────────────────────────────────────────────

/** Сколько постов берём у каждого и у кого (правила из спеки, раздел «Пул»). */
export function planPool(
  players: Player[],
  perPlayer: number,
  opts: PoolOptions = {},
): { k: number; take: Map<string, Post[]> } {
  const avail = new Map(players.map((p) => [p.id, playablePosts(p, opts)]));
  // 1. Пост, который есть у двух и больше игроков, выкидывается у всех
  //    (видео, которое лайкнули двое, не угадать). Считаем по всем постам, не только по режиму.
  const owners = new Map<string, Set<string>>();
  for (const p of players) for (const post of p.posts) {
    const set = owners.get(post.id) ?? new Set<string>();
    set.add(p.id);
    owners.set(post.id, set);
  }
  const unique = new Map<string, Post[]>();
  for (const p of players) {
    const seen = new Set<string>();
    unique.set(
      p.id,
      avail.get(p.id)!.filter((post) => {
        if ((owners.get(post.id)?.size ?? 0) > 1 || seen.has(post.id)) return false;
        seen.add(post.id);
        return true;
      }),
    );
  }

  // 2. k = min(настройка, минимум среди тех, у кого хотя бы 3).
  const full = players.filter((p) => (unique.get(p.id)?.length ?? 0) >= 3);
  const k = full.length
    ? Math.min(perPlayer, ...full.map((p) => unique.get(p.id)!.length))
    : perPlayer;

  // 3. Первые k (самые свежие); у кого 1–2 — все или ничего, по решению ведущего.
  const take = new Map<string, Post[]>();
  for (const p of players) {
    const posts = unique.get(p.id) ?? [];
    if (posts.length >= 3) take.set(p.id, posts.slice(0, k));
    else if (posts.length > 0 && p.includeFew) take.set(p.id, posts);
  }
  return { k, take };
}

/** Перемешать так, чтобы один владелец не шёл два раза подряд, когда это возможно. */
export function shufflePool(items: PoolItem[], rng: Rng): PoolItem[] {
  const buckets = new Map<string, PoolItem[]>();
  for (const it of items) {
    const b = buckets.get(it.ownerId) ?? [];
    b.push(it);
    buckets.set(it.ownerId, b);
  }
  for (const b of buckets.values()) fisherYates(b, rng);

  const out: PoolItem[] = [];
  let last: string | null = null;
  while (out.length < items.length) {
    const left = [...buckets.entries()].filter(([, b]) => b.length > 0);
    const remaining = items.length - out.length;
    // Если один владелец занимает больше половины остатка, ставим его сейчас, иначе потом не разнести.
    const forced = left.find(([id, b]) => id !== last && b.length * 2 > remaining);
    let pick: [string, PoolItem[]];
    if (forced) pick = forced;
    else {
      const options = left.filter(([id]) => id !== last);
      const pool = options.length ? options : left;
      // Вес пропорционален остатку, чтобы большие кучи не скапливались в конце.
      const total = pool.reduce((s, [, b]) => s + b.length, 0);
      let r = rng() * total;
      pick = pool[pool.length - 1]!;
      for (const entry of pool) {
        r -= entry[1].length;
        if (r < 0) {
          pick = entry;
          break;
        }
      }
    }
    out.push(pick[1].shift()!);
    last = pick[0];
  }
  return out;
}

function fisherYates<T>(arr: T[], rng: Rng): void {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j]!, arr[i]!];
  }
}

export function buildPool(room: Room, rng: Rng): PoolItem[] {
  const { take } = planPool(room.players, room.settings.perPlayer, poolOptions(room));
  const items: PoolItem[] = [];
  for (const [ownerId, posts] of take) for (const post of posts) items.push({ post, ownerId });
  return shufflePool(items, rng);
}

export function startCheck(room: Room): string | null {
  if (room.phase !== 'lobby') return 'Игра уже идёт';
  if (room.players.length < 2) return 'Нужно хотя бы двое игроков';
  const busy = room.players.filter((p) => p.scrape.status === 'queued' || p.scrape.status === 'running');
  if (busy.length) return `Ещё ищем репосты: ${busy.map((p) => p.name).join(', ')}`;
  const { take } = planPool(room.players, room.settings.perPlayer, poolOptions(room));
  if (take.size === 0) {
    const what = { reposts: 'репостов', likes: 'лайков', both: 'репостов и лайков' }[room.settings.source];
    const anyUsed = room.players.some((p) => playablePosts(p, { source: room.settings.source }).length > 0);
    const all = { reposts: 'репосты', likes: 'лайки', both: 'репосты и лайки' }[room.settings.source];
    return anyUsed ? `Все ${all} уже были в прошлых партиях. Обновите поиск или смените режим` : `Ни у кого нет ${what}`;
  }
  return null;
}

// ─── Раунды ────────────────────────────────────────────────────────

export function startGame(room: Room, now: number, rng: Rng): void {
  const why = startCheck(room);
  if (why) throw new GameError(why);
  room.pool = buildPool(room, rng);
  for (const p of room.players) p.score = 0;
  beginRound(room, 0, now);
}

function beginRound(room: Room, index: number, now: number): void {
  room.phase = 'round';
  const shown = room.pool[index]?.post.id;
  if (shown && !room.used.includes(shown)) room.used.push(shown);
  room.round = {
    index,
    startedAt: now,
    openFallbackAt: now + OPEN_FALLBACK_MS,
    voteOpenAt: null,
    deadline: null,
    pausedRemaining: null,
    votes: {},
    revealed: false,
    gains: {},
  };
}

export function currentItem(room: Room): PoolItem | null {
  return room.round ? (room.pool[room.round.index] ?? null) : null;
}

/** Доска сообщила, что пост заиграл, или истекло ожидание: открываем голосование. */
export function openVote(room: Room, now: number): void {
  const r = room.round;
  if (room.phase !== 'round' || !r || r.voteOpenAt !== null || r.pausedRemaining !== null) return;
  r.voteOpenAt = now;
  r.deadline = now + room.settings.timerSec * 1000;
}

/** Кто может голосовать в этом раунде: подключённые, кроме владельца. */
export function eligibleVoters(room: Room): Player[] {
  const owner = currentItem(room)?.ownerId;
  return room.players.filter((p) => p.connected && p.id !== owner);
}

export function vote(room: Room, voterId: string, targetId: string, clientAt: number, now: number): void {
  const r = room.round;
  if (room.phase !== 'round' || !r || r.voteOpenAt === null || r.deadline === null) throw new GameError('Голосование закрыто');
  if (r.pausedRemaining !== null) throw new GameError('Пауза');
  if (!room.players.some((p) => p.id === voterId)) throw new GameError('Нет такого игрока');
  if (voterId === targetId) throw new GameError('За себя нельзя');
  if (!room.players.some((p) => p.id === targetId)) throw new GameError('Нет такого игрока');
  if (r.votes[voterId]) throw new GameError('Голос уже принят');
  // Метка клиента с поправкой часов, но не раньше открытия и не позже сервера/дедлайна.
  const at = Math.min(Math.max(clientAt, r.voteOpenAt), now, r.deadline);
  r.votes[voterId] = { targetId, at };
  if (allVoted(room)) reveal(room, now);
}

function allVoted(room: Room): boolean {
  const r = room.round!;
  const owner = currentItem(room)?.ownerId;
  const need = eligibleVoters(room);
  const ownerConnected = room.players.some((p) => p.id === owner && p.connected);
  // Владелец тоже «голосует» для вида: ждём и его, иначе мгновенное раскрытие его выдаст.
  const ownerDone = !ownerConnected || (owner !== undefined && r.votes[owner] !== undefined);
  return need.length > 0 && need.every((p) => r.votes[p.id]) && ownerDone;
}

export function scoreFor(voteAt: number, openAt: number, timerMs: number): number {
  const remaining = Math.max(0, Math.min(timerMs, openAt + timerMs - voteAt));
  return Math.round(500 + 500 * (remaining / timerMs));
}

export function reveal(room: Room, now: number): void {
  const r = room.round;
  const item = currentItem(room);
  if (room.phase !== 'round' || !r || !item) return;
  if (r.voteOpenAt === null) openVote(room, now);
  const timerMs = room.settings.timerSec * 1000;
  const gains: Record<string, number> = {};
  let fooled = 0;
  for (const [voterId, v] of Object.entries(r.votes)) {
    if (voterId === item.ownerId) continue;
    if (v.targetId === item.ownerId) gains[voterId] = scoreFor(v.at, r.voteOpenAt!, timerMs);
    else fooled++;
  }
  if (fooled) gains[item.ownerId] = (gains[item.ownerId] ?? 0) + fooled * OWNER_BONUS;
  for (const p of room.players) p.score += gains[p.id] ?? 0;
  r.gains = gains;
  r.revealed = true;
  r.pausedRemaining = null;
  room.phase = 'reveal';
}

export function next(room: Room, now: number): void {
  if (room.phase === 'round') throw new GameError('Сначала раскройте ответ');
  if (room.phase !== 'reveal' || !room.round) throw new GameError('Игра не идёт');
  const index = room.round.index + 1;
  if (index >= room.pool.length) endGame(room);
  else beginRound(room, index, now);
}

/** Пост не играет на доске: убираем его без очков и сразу идём дальше. */
export function skip(room: Room, now: number): void {
  const r = room.round;
  if (!r || (room.phase !== 'round' && room.phase !== 'reveal')) throw new GameError('Игра не идёт');
  if (r.revealed) throw new GameError('Ответ уже раскрыт');
  room.pool.splice(r.index, 1);
  if (r.index >= room.pool.length) endGame(room);
  else beginRound(room, r.index, now);
}

export function togglePause(room: Room, now: number): void {
  const r = room.round;
  if (room.phase !== 'round' || !r) throw new GameError('Пауза только во время раунда');
  if (r.pausedRemaining === null) {
    if (r.deadline !== null) r.pausedRemaining = Math.max(0, r.deadline - now);
    else r.pausedRemaining = Math.max(0, r.openFallbackAt - now);
  } else {
    if (r.voteOpenAt !== null) {
      r.deadline = now + r.pausedRemaining;
    } else {
      r.openFallbackAt = now + r.pausedRemaining;
    }
    r.pausedRemaining = null;
  }
}

export function endGame(room: Room): void {
  room.phase = 'podium';
  room.round = null;
}

/** С подиума в лобби: игроки, их посты и настройки остаются, очки обнуляются. */
export function playAgain(room: Room): void {
  if (room.phase !== 'podium') throw new GameError('Сначала доиграйте партию');
  room.phase = 'lobby';
  room.round = null;
  room.pool = [];
  room.gameNo += 1;
  for (const p of room.players) p.score = 0;
}

/** Таймер снаружи: что должно случиться к моменту `now`. */
export function tick(room: Room, now: number): void {
  const r = room.round;
  if (room.phase !== 'round' || !r || r.pausedRemaining !== null) return;
  if (r.voteOpenAt === null && now >= r.openFallbackAt) openVote(room, now);
  if (r.deadline !== null && now >= r.deadline) reveal(room, now);
}

/** Когда в следующий раз позвать `tick`. */
export function nextWake(room: Room): number | null {
  const r = room.round;
  if (room.phase !== 'round' || !r || r.pausedRemaining !== null) return null;
  if (r.voteOpenAt === null) return r.openFallbackAt;
  return r.deadline;
}

export function setConnected(room: Room, playerId: string, connected: boolean, now: number): void {
  const p = room.players.find((x) => x.id === playerId);
  if (!p) return;
  p.connected = connected;
  // Отвалился последний, кого ждали: раскрываем.
  if (!connected && room.phase === 'round' && room.round?.voteOpenAt !== null && room.round) {
    const need = eligibleVoters(room);
    if (need.length > 0 && allVoted(room)) reveal(room, now);
  }
}

export function places(players: Pick<Player, 'id' | 'score'>[]): Map<string, number> {
  const sorted = [...players].sort((a, b) => b.score - a.score);
  const out = new Map<string, number>();
  let place = 0;
  let prev: number | null = null;
  sorted.forEach((p, i) => {
    if (p.score !== prev) place = i + 1;
    prev = p.score;
    out.set(p.id, place);
  });
  return out;
}
