// Игровой движок: чистые функции над состоянием комнаты. Время и случайность приходят снаружи.

import {
  COLLECT_RANGE,
  DEFAULT_SETTINGS,
  PER_PLAYER_RANGE,
  TIMER_RANGE,
  type Phase,
  type Post,
  type PostKind,
  type ScrapeInfo,
  type ScrapeProfile,
  type Settings,
  type SourceMode,
} from '@repostless/shared';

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
  /** Имя и аватар из TikTok: карточка «Это вы?». null — ещё не знаем. */
  profile: ScrapeProfile | null;
  /** Игрок нажал «Да, это я» (или вошёл с запомненным подтверждённым профилем). */
  confirmed: boolean;
}

export interface PoolItem {
  post: Post;
  /** Владельцы поста. Обычно один; два и больше — общий пост: его репостнули или лайкнули несколько игроков. */
  ownerIds: string[];
  /** Как каждый владелец отметил пост: репост или лайк. */
  kinds: Record<string, PostKind>;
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
  /** Когда видео доиграет: `board` или id игрока → серверное время. Нет в комнатах, сохранённых раньше. */
  videoEnds?: Record<string, number>;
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
  /** Посты, сыгранные за последние сутки в других комнатах: тоже не повторяются. */
  playedRecently: string[];
  /** Посты, сыгранные в других комнатах давно: берём, только если новых не хватает. */
  playedBefore: string[];
}

export const OPEN_FALLBACK_MS = 3000;
/** Общий экран в `Round.videoEnds`. */
export const BOARD_WATCHER = 'board';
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
    playedRecently: [],
    playedBefore: [],
  };
}

/** Комнаты, сохранённые до появления повторных партий, лайков и общих постов. */
export function upgradeRoom(room: Room): Room {
  room.gameNo ??= 1;
  room.used ??= [];
  room.playedRecently ??= [];
  room.playedBefore ??= [];
  room.settings.source ??= 'both';
  room.settings.watch ??= DEFAULT_SETTINGS.watch;
  room.settings.collect ??= { ...DEFAULT_SETTINGS.collect };
  // Игроки, вошедшие до карточки «Это вы?», считаются подтверждёнными.
  for (const p of room.players ?? []) {
    p.profile ??= null;
    p.confirmed ??= true;
  }
  room.pool = (room.pool ?? []).map((it) => {
    const old = it as PoolItem & { ownerId?: string };
    if (old.ownerIds) return old;
    const id = old.ownerId ?? '';
    return { post: old.post, ownerIds: [id], kinds: { [id]: kindOf(old.post) } };
  });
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
  if (patch.watch !== undefined) {
    if (patch.watch !== 'board' && patch.watch !== 'phones') throw new GameError('Неизвестный режим показа');
    room.settings.watch = patch.watch;
  }
  if (patch.collect !== undefined) {
    const { reposts, likes } = patch.collect ?? {};
    if (!Number.isFinite(reposts) || !Number.isFinite(likes)) throw new GameError('Сколько собирать, нужно указать числом');
    room.settings.collect = { reposts: clamp(reposts, COLLECT_RANGE.reposts), likes: clamp(likes, COLLECT_RANGE.likes) };
  }
}

export interface PoolOptions {
  source?: SourceMode;
  /** Уже показанные посты: в пул не берём. */
  used?: ReadonlySet<string>;
  /** Сыгранные давно: ставим в конец, после ещё не показанных. */
  stale?: ReadonlySet<string>;
  /** Выбирать случайно. Без него порядок как пришёл: для подсчётов хватает. */
  rng?: Rng;
}

/** В каком порядке брать посты: случайно, а сыгранные давно — после всех остальных. */
function pickOrder<T>(items: T[], idOf: (item: T) => string, opts: PoolOptions): T[] {
  const out = [...items];
  if (opts.rng) fisherYates(out, opts.rng);
  return staleLast(out, idOf, opts);
}

function staleLast<T>(items: T[], idOf: (item: T) => string, { stale }: PoolOptions): T[] {
  if (!stale?.size) return items;
  return [...items.filter((it) => !stale.has(idOf(it))), ...items.filter((it) => stale.has(idOf(it)))];
}

/** Посты игрока, которые подходят под режим и ещё не показывались. */
export function playablePosts(p: Player, opts: PoolOptions = {}): Post[] {
  const source = opts.source ?? 'both';
  const ok = pickOrder(
    p.posts.filter((post) => sourceAllows(source, post) && !opts.used?.has(post.id)),
    (post) => post.id,
    opts,
  );
  if (source !== 'both') return ok;
  // Всё вместе: чередуем репост и лайк, иначе первые k окажутся одними репостами.
  const reposts = ok.filter((post) => kindOf(post) === 'repost');
  const likes = ok.filter((post) => kindOf(post) === 'like');
  const out: Post[] = [];
  for (let i = 0; i < Math.max(reposts.length, likes.length); i++) {
    if (reposts[i]) out.push(reposts[i]!);
    if (likes[i]) out.push(likes[i]!);
  }
  // Чередование могло поставить давно сыгранный репост перед новым лайком.
  return staleLast(out, (post) => post.id, opts);
}

export function poolOptions(room: Room): PoolOptions {
  return {
    source: room.settings.source,
    used: new Set([...room.used, ...room.playedRecently]),
    stale: new Set(room.playedBefore),
  };
}

// ─── Пул ───────────────────────────────────────────────────────────

/** Сколько общих постов берём в партию при `k` постов на человека. */
export const sharedLimit = (k: number): number => Math.max(1, Math.ceil(k / 2));

/** Сколько постов берём у каждого и у кого (правила из спеки, раздел «Пул»). */
export function planPool(
  players: Player[],
  perPlayer: number,
  opts: PoolOptions = {},
): { k: number; take: Map<string, Post[]>; shared: PoolItem[] } {
  const avail = new Map(players.map((p) => [p.id, playablePosts(p, opts)]));
  // 1. Кто чем владеет: id поста → игрок → репост или лайк. Считаем только посты,
  //    которые подходят под режим: в «Репостах» чужой лайк того же видео не в счёт.
  const owners = new Map<string, Map<string, PostKind>>();
  const firstSeen = new Map<string, Post>();
  for (const p of players) {
    for (const post of avail.get(p.id)!) {
      const byPlayer = owners.get(post.id) ?? new Map<string, PostKind>();
      // Один и тот же пост у игрока и в репостах, и в лайках: считаем репостом.
      if (byPlayer.get(p.id) !== 'repost') byPlayer.set(p.id, kindOf(post));
      owners.set(post.id, byPlayer);
      if (!firstSeen.has(post.id)) firstSeen.set(post.id, post);
    }
  }

  // 2. Свои посты: только те, что есть у одного игрока.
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

  // 3. k = min(настройка, минимум среди тех, у кого хотя бы 3).
  const full = players.filter((p) => (unique.get(p.id)?.length ?? 0) >= 3);
  const k = full.length
    ? Math.min(perPlayer, ...full.map((p) => unique.get(p.id)!.length))
    : perPlayer;

  // 4. Первые k (порядок случайный, см. pickOrder); у кого 1–2 — все или ничего, по решению ведущего.
  const take = new Map<string, Post[]>();
  for (const p of players) {
    const posts = unique.get(p.id) ?? [];
    if (posts.length >= 3) take.set(p.id, posts.slice(0, k));
    else if (posts.length > 0 && p.includeFew) take.set(p.id, posts);
  }

  // 5. Общие посты (у двух и больше) идут отдельными раундами: случайные, не больше половины k.
  const order = new Map(players.map((p, i) => [p.id, i]));
  const allShared: PoolItem[] = [...owners.entries()]
    .filter(([, byPlayer]) => byPlayer.size > 1)
    .map(([id, byPlayer]) => {
      const kinds = Object.fromEntries(byPlayer);
      const post = firstSeen.get(id)!;
      const anyRepost = [...byPlayer.values()].includes('repost');
      return {
        post: { ...post, kind: anyRepost ? ('repost' as const) : ('like' as const) },
        ownerIds: [...byPlayer.keys()].sort((a, b) => order.get(a)! - order.get(b)!),
        kinds,
      };
    });
  const shared = pickOrder(allShared, (it) => it.post.id, opts).slice(0, sharedLimit(k));
  return { k, take, shared };
}

/** Перемешать так, чтобы один владелец не шёл два раза подряд, когда это возможно. */
export function shufflePool(items: PoolItem[], rng: Rng): PoolItem[] {
  const buckets = new Map<string, PoolItem[]>();
  for (const it of items) {
    const key = it.ownerIds.join('+');
    const b = buckets.get(key) ?? [];
    b.push(it);
    buckets.set(key, b);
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
  const { take, shared } = planPool(room.players, room.settings.perPlayer, { ...poolOptions(room), rng });
  const items: PoolItem[] = [...shared];
  for (const [ownerId, posts] of take)
    for (const post of posts) items.push({ post, ownerIds: [ownerId], kinds: { [ownerId]: kindOf(post) } });
  return shufflePool(items, rng);
}

export function startCheck(room: Room): string | null {
  if (room.phase !== 'lobby') return 'Игра уже идёт';
  if (room.players.length < 2) return 'Нужно хотя бы двое игроков';
  const busy = room.players.filter((p) => p.scrape.status === 'queued' || p.scrape.status === 'running');
  if (busy.length) return `Ещё ищем репосты: ${busy.map((p) => p.name).join(', ')}`;
  const { take, shared } = planPool(room.players, room.settings.perPlayer, poolOptions(room));
  if (take.size === 0 && shared.length === 0) {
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

/** Дольше видео в TikTok не бывает: оценку больше этой считаем ошибкой. */
const MAX_VIDEO_MS = 60 * 60_000;

/** Экран или телефон (`watcher`) сообщил, сколько видео осталось. false — сообщение не к месту. */
export function setVideoLeft(room: Room, watcher: string, postId: unknown, leftMs: unknown, now: number): boolean {
  const r = room.round;
  if (!r || currentItem(room)?.post.id !== postId) return false;
  if (typeof leftMs !== 'number' || !(leftMs >= 0 && leftMs <= MAX_VIDEO_MS)) return false;
  r.videoEnds = { ...r.videoEnds, [watcher]: now + leftMs };
  return true;
}

/** Когда видео доиграет у последнего из тех, кто на связи. */
export function videoEndsAt(room: Room): number | null {
  const ends = Object.entries(room.round?.videoEnds ?? {})
    .filter(([id]) => id === BOARD_WATCHER || room.players.some((p) => p.id === id && p.connected))
    .map(([, at]) => at);
  return ends.length ? Math.max(...ends) : null;
}

/** Владельцы текущего поста. */
export function currentOwners(room: Room): string[] {
  return currentItem(room)?.ownerIds ?? [];
}

/** Кто может голосовать в этом раунде: подключённые, кроме владельцев. */
export function eligibleVoters(room: Room): Player[] {
  const owners = currentOwners(room);
  return room.players.filter((p) => p.connected && !owners.includes(p.id));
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
  const owners = currentOwners(room);
  const need = eligibleVoters(room);
  // Владельцы тоже «голосуют» для вида: ждём и их, иначе мгновенное раскрытие их выдаст.
  const ownersDone = room.players.filter((p) => owners.includes(p.id) && p.connected).every((p) => r.votes[p.id] !== undefined);
  return need.length > 0 && need.every((p) => r.votes[p.id]) && ownersDone;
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
  // Голос за любого из владельцев верный. Голоса самих владельцев — для вида.
  for (const [voterId, v] of Object.entries(r.votes)) {
    if (item.ownerIds.includes(voterId)) continue;
    if (item.ownerIds.includes(v.targetId)) gains[voterId] = scoreFor(v.at, r.voteOpenAt!, timerMs);
    else fooled++;
  }
  // Каждый владелец получает бонус за каждого обманутого.
  if (fooled) for (const ownerId of item.ownerIds) gains[ownerId] = (gains[ownerId] ?? 0) + fooled * OWNER_BONUS;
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
    if (r.voteOpenAt !== null && r.deadline !== null) {
      // Пауза не идёт в зачёт: начало голосования сдвигается вместе с дедлайном,
      // иначе голос после паузы получал бы меньше очков.
      const shift = now + r.pausedRemaining - r.deadline;
      r.deadline += shift;
      r.voteOpenAt += shift;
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
