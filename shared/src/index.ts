// Общие типы сервера и клиента: формат скрапера, проекции по ролям, сокет-события.

export type PostType = 'video' | 'photo';

/** Откуда пост у игрока: он его репостнул или лайкнул. */
export type PostKind = 'repost' | 'like';

/** Что угадываем в партии. */
export type SourceMode = 'reposts' | 'likes' | 'both';

export const KIND_VERB: Record<PostKind, string> = { repost: 'репостнул(а)', like: 'лайкнул(а)' };
export const KIND_QUESTION: Record<PostKind, string> = { repost: 'Чей это репост?', like: 'Чей это лайк?' };
export const KIND_YOURS: Record<PostKind, string> = { repost: 'это был ваш репост', like: 'это был ваш лайк' };
export const SOURCE_LABEL: Record<SourceMode, string> = { reposts: 'Репосты', likes: 'Лайки', both: 'Всё вместе' };
const KIND_VERB_MANY: Record<PostKind, string> = { repost: 'репостнули', like: 'лайкнули' };

/** Где смотрят посты: на общем экране (все в одной комнате) или каждый на своём телефоне (онлайн). */
export type WatchMode = 'board' | 'phones';
export const WATCH_LABEL: Record<WatchMode, string> = { board: 'На общем экране', phones: 'Каждый на телефоне' };

/** Владелец поста для подписи «… репостнул(а)». */
export interface PostOwner {
  id: string;
  name: string;
  kind: PostKind;
}

/** «Аня репостнул(а)», «Аня и Боря репостнули», «Аня репостнул(а), Боря лайкнул(а)». */
export function ownersPhrase(owners: Pick<PostOwner, 'name' | 'kind'>[]): string {
  if (owners.length === 0) return '';
  if (owners.length === 1) return `${owners[0]!.name} ${KIND_VERB[owners[0]!.kind]}`;
  const kinds = new Set(owners.map((o) => o.kind));
  if (kinds.size === 1) {
    const names = owners.map((o) => o.name);
    return `${names.slice(0, -1).join(', ')} и ${names.at(-1)} ${KIND_VERB_MANY[owners[0]!.kind]}`;
  }
  return owners.map((o) => `${o.name} ${KIND_VERB[o.kind]}`).join(', ');
}

/** «1 пост», «3 поста», «5 постов». */
export function plural(n: number, [one, few, many]: [string, string, string]): string {
  const m10 = n % 10;
  const m100 = n % 100;
  const word = m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many;
  return `${n} ${word}`;
}
export const POSTS: [string, string, string] = ['пост', 'поста', 'постов'];
export const REPOSTS: [string, string, string] = ['репост', 'репоста', 'репостов'];
export const LIKES: [string, string, string] = ['лайк', 'лайка', 'лайков'];

export interface PostStats {
  likes: number;
  comments: number;
  saves: number;
  shares: number;
}

/** Пост в том виде, в каком его присылает расширение ведущего (или демо-набор). */
export interface Post {
  id: string;
  type: PostType;
  /** Фото-пост: пути картинок под `/cache/`, например `media/<код комнаты>/<id>/1`. */
  images: string[];
  audio: string | null;
  authorUniqueId: string;
  authorNickname: string;
  authorAvatar: string;
  desc: string;
  musicTitle: string;
  cover: string;
  createTime: number;
  stats: PostStats;
  /** Репост или лайк игрока. Нет поля — репост (старый кэш). */
  kind?: PostKind;
}

export type ScrapeStatus =
  | 'queued'
  | 'running'
  | 'ok'
  | 'private'
  | 'not_found'
  | 'empty'
  | 'captcha'
  /** В браузере ведущего нет входа в TikTok: гостю чужие репосты не видны. */
  | 'login'
  | 'error';

export interface ScrapeInfo {
  status: ScrapeStatus;
  /** Сколько постов годится для игры (после отсева), репосты и лайки вместе. */
  count: number;
  reposts?: number;
  likes?: number;
  /** Вкладка «Понравившиеся» закрыта или не нашлась. */
  likesHidden?: boolean;
  /** Вкладка «Репосты» закрыта или не нашлась. */
  repostsHidden?: boolean;
  /** Репосты не видны, потому что в браузере ведущего нет входа в TikTok. */
  repostsNeedLogin?: boolean;
  error?: string;
}

export interface Settings {
  /** Видео на человека, 3–8. */
  perPlayer: number;
  /** Таймер голосования, секунды. */
  timerSec: number;
  /** Угадываем репосты, лайки или всё вместе. */
  source: SourceMode;
  /** Где смотрят посты: на общем экране или каждый на своём телефоне. */
  watch: WatchMode;
}

export const DEFAULT_SETTINGS: Settings = { perPlayer: 6, timerSec: 20, source: 'both', watch: 'board' };
export const PER_PLAYER_RANGE = [3, 8] as const;
export const TIMER_RANGE = [10, 60] as const;

export type Phase = 'lobby' | 'round' | 'reveal' | 'podium';

export interface PublicPlayer {
  id: string;
  name: string;
  nick: string;
  connected: boolean;
  score: number;
  scrape: ScrapeInfo;
  /** У игрока 1–2 поста: ведущий решает, брать их или нет. */
  includeFew: boolean;
  /** Аватар из TikTok (только ведущему и доске). */
  avatar: string | null;
  /** Игрок подтвердил «Да, это я». */
  confirmed: boolean;
}

export interface RevealInfo {
  /** Владельцы поста: у общего поста их несколько, верен голос за любого. */
  owners: PostOwner[];
  votes: { voterId: string; targetId: string }[];
  gains: Record<string, number>;
  /** Сколько проголосовавших не угадали (владелец не считается). */
  fooled: number;
  voters: number;
}

/** То, что видят доска и ведущий. Владелец текущего поста здесь появляется только в `reveal`. */
export interface BoardRound {
  index: number;
  total: number;
  post: Post;
  voteOpen: boolean;
  /** Серверное время конца голосования (мс). */
  deadline: number | null;
  /** Остаток при паузе (мс). */
  pausedRemaining: number | null;
  timerMs: number;
  voted: number;
  eligible: number;
  /** Серверное время, когда видео доиграет у всех, кто его смотрит (мс); null — неизвестно или это карусель. */
  videoEndsAt: number | null;
  reveal: RevealInfo | null;
}

export interface BoardView {
  role: 'board';
  code: string;
  phase: Phase;
  players: PublicPlayer[];
  settings: Settings;
  round: BoardRound | null;
  /** Сколько постов войдёт в игру, если нажать «Начать» сейчас. */
  poolPreview: number;
  /** Какая по счёту партия в этой комнате (с 1). */
  gameNo: number;
  /** Сколько постов уже показано в прошлых партиях: они не повторяются. */
  usedCount: number;
}

export interface HostView extends Omit<BoardView, 'role'> {
  role: 'host';
  canStart: boolean;
  startHint: string | null;
  /** Идёт демо: посты из демо-набора, можно добавить ботов. */
  mock: boolean;
  /** Демо-агент на связи (`npm run agent:demo`). */
  agentOnline: boolean;
}

export interface PlayerRound {
  index: number;
  total: number;
  voteOpen: boolean;
  deadline: number | null;
  pausedRemaining: number | null;
  timerMs: number;
  /** Только у владельца поста: «это твой». */
  mine: boolean;
  /** Репост или лайк: «Чей это репост?» / «Чей это лайк?». */
  kind: PostKind;
  /** Сам пост: в режиме «Каждый на телефоне», иначе его показывает общий экран. */
  post: Post | null;
  myVote: string | null;
  result: null | {
    /** Владельцы: у общего поста их несколько. */
    owners: PostOwner[];
    correct: boolean;
    gain: number;
    fooled: number;
    voters: number;
  };
}

export interface PlayerView {
  role: 'player';
  code: string;
  phase: Phase;
  me: {
    id: string;
    name: string;
    nick: string;
    score: number;
    place: number;
    scrape: ScrapeInfo;
    /** Имя и аватар из TikTok для карточки «Это вы?»; null — скрапер ещё не ответил. */
    profile: ScrapeProfile | null;
    confirmed: boolean;
  };
  /** Все игроки, кроме себя: кнопки голосования. */
  others: { id: string; name: string }[];
  round: PlayerRound | null;
  standings: { id: string; name: string; score: number; place: number }[];
}

export type View = BoardView | HostView | PlayerView;

// ─── Действия ведущего ─────────────────────────────────────────────

export type HostAction =
  | { type: 'settings'; settings: Partial<Settings> }
  | { type: 'includeFew'; playerId: string; include: boolean }
  | { type: 'kick'; playerId: string }
  /** Демо-режим: раздать игроку посты заново. */
  | { type: 'retryScrape'; playerId: string }
  /** Расширение ведущего открыло профиль игрока. */
  | { type: 'collecting'; playerId: string; nick: string }
  /** Расширение закончило: посты и итог по вкладкам. */
  | { type: 'collected'; playerId: string; nick: string; outcome: CollectedOutcome }
  | { type: 'start' }
  | { type: 'next' }
  | { type: 'revealNow' }
  | { type: 'pause' }
  | { type: 'skip' }
  | { type: 'end' }
  /** С подиума обратно в лобби: те же игроки, новые посты. */
  | { type: 'playAgain' }
  /** Только в режиме заглушки: тестовые игроки, которые голосуют сами. */
  | { type: 'addBots' };

/** Что собрало расширение ведущего по одному нику. */
export interface CollectedOutcome {
  status: Exclude<ScrapeStatus, 'queued' | 'running'>;
  posts: Post[];
  error?: string;
  sources?: { reposts?: ScrapeStatus; likes?: ScrapeStatus };
  profile?: ScrapeProfile;
}

/** Состояние демо-агента. */
export interface AgentInfo {
  online: boolean;
  /** Демо-режим: посты из демо-набора, можно добавить ботов. */
  mock: boolean;
}

// ─── Сокет-события ─────────────────────────────────────────────────

export type Ack<T> = (res: { ok: true; data: T } | { ok: false; error: string }) => void;

export interface ClientToServer {
  /** Ответ: серверное время и метка замера; телефон сразу шлёт её обратно в `clock:probe`. */
  'clock:ping': (cb: (r: { t: number; probe: string }) => void) => void;
  /** Замыкает замер пинга: по нему сервер сверяет время реакции. Без ответа. */
  'clock:probe': (p: { probe: string }) => void;
  'host:create': (cb: Ack<{ code: string; hostToken: string }>) => void;
  'host:attach': (p: { code: string; hostToken: string }, cb: Ack<null>) => void;
  'host:action': (p: { code: string; hostToken: string; action: HostAction }, cb: Ack<null>) => void;
  'board:attach': (p: { code: string }, cb: Ack<null>) => void;
  'board:playing': (p: { code: string; index: number }) => void;
  /** Экран или телефон сообщает, сколько видео осталось до конца. Без ответа. */
  'board:videoLeft': (p: { code: string; postId: string; leftMs: number }) => void;
  'player:join': (
    /** `confirmed` — телефон помнит, что этот ник уже подтверждали. */
    p: { code: string; name: string; nick: string; confirmed?: boolean },
    cb: Ack<{ playerId: string; token: string }>,
  ) => void;
  'player:confirm': (p: { code: string; token: string }, cb: Ack<null>) => void;
  'player:changeNick': (p: { code: string; token: string; nick: string }, cb: Ack<null>) => void;
  'player:rejoin': (p: { code: string; token: string }, cb: Ack<{ playerId: string }>) => void;
  /** `reactionMs` — сколько кнопки горели на телефоне до нажатия; null — не горели. */
  'player:vote': (p: { code: string; token: string; targetId: string; reactionMs: number | null }, cb: Ack<null>) => void;
}

export interface ServerToClient {
  view: (v: View) => void;
  kicked: () => void;
}

/** Ник в любом виде (`@Nick`, ссылка на профиль) → `nick`.  */
export function normalizeNick(raw: string): string {
  let text = raw.trim();
  const m = /tiktok\.com\/@([^/?#\s]+)/i.exec(text);
  if (m?.[1]) text = m[1];
  return text.replace(/^@+/, '').trim().toLowerCase();
}

export const GAME_TITLE = 'Repostless';

// ─── Провод: сообщения по WebSocket ────────────────────────────────
// Как в Свояке: своя тонкая обёртка вместо Socket.IO, потому что на Cloudflare
// комнату держит Durable Object, а он говорит на голом WebSocket.
// Клиент → сервер: `{ e, d?, i? }` — событие, данные и номер запроса, если нужен ответ.
// Сервер → клиент: `{ a, r }` — ответ на запрос номер `a`, либо `{ e, d }` — событие.

export interface WireRequest {
  e: string;
  d?: unknown;
  i?: number;
}

export type WireMessage = { a: number; r: unknown } | { e: string; d: unknown };

/** Код закрытия: комнаты больше нет, переподключаться не нужно. */
export const CLOSE_ROOM_GONE = 4404;

export function parseWireRequest(raw: string): WireRequest | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  if (typeof record['e'] !== 'string' || record['e'].length > 64) return null;
  const id = record['i'];
  if (id !== undefined && (typeof id !== 'number' || !Number.isSafeInteger(id))) return null;
  return { e: record['e'], ...('d' in record ? { d: record['d'] } : {}), ...(id !== undefined ? { i: id } : {}) };
}

/** Код комнаты: четыре латинские буквы без I и O. */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
export const isRoomCode = (code: string): boolean => /^[A-HJ-NP-Z]{4}$/.test(code);

// ─── Демо-агент ⇄ облако ──────────────────────────────────────────

/** Задание агенту: раздать игроку посты. */
export interface ScrapeJob {
  id: string;
  code: string;
  playerId: string;
  nick: string;
}

/** Профиль игрока в TikTok для карточки «Это вы?». */
export interface ScrapeProfile {
  nickname: string;
  avatar: string;
}

/** Агент → облако. */
export type AgentMessage =
  | { e: 'hello'; d: { mock: boolean; lanUrl: string | null } }
  | { e: 'started'; d: { jobId: string } }
  /** Скрапер узнал профиль: приходит раньше итога, задание не закрывает. */
  | { e: 'profile'; d: { jobId: string; profile: ScrapeProfile } }
  | {
      e: 'result';
      d: {
        jobId: string;
        status: Exclude<ScrapeStatus, 'queued' | 'running'>;
        posts: Post[];
        error?: string;
        sources?: { reposts?: ScrapeStatus; likes?: ScrapeStatus };
        profile?: ScrapeProfile;
      };
    };
