// Общие типы сервера и клиента: формат скрапера, проекции по ролям, сокет-события.

export type PostType = 'video' | 'photo';

export interface PostStats {
  likes: number;
  comments: number;
  saves: number;
  shares: number;
}

/** Пост в том виде, в каком его отдаёт скрапер (`scraper/scrape.py`). */
export interface Post {
  id: string;
  type: PostType;
  /** Фото-пост: пути картинок относительно `data/cache`, например `media/<id>/1.jpg`. */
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
}

export type ScrapeStatus =
  | 'queued'
  | 'running'
  | 'ok'
  | 'private'
  | 'not_found'
  | 'empty'
  | 'captcha'
  | 'error';

export interface ScrapeInfo {
  status: ScrapeStatus;
  /** Сколько постов годится для игры (после отсева). */
  count: number;
  error?: string;
}

export interface Settings {
  /** Видео на человека, 3–8. */
  perPlayer: number;
  /** Таймер голосования, секунды. */
  timerSec: number;
}

export const DEFAULT_SETTINGS: Settings = { perPlayer: 6, timerSec: 20 };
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
}

export interface RevealInfo {
  ownerId: string;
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
}

export interface HostView extends Omit<BoardView, 'role'> {
  role: 'host';
  canStart: boolean;
  startHint: string | null;
  /** Сервер запущен с заглушкой вместо скрапера. */
  mock: boolean;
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
  myVote: string | null;
  result: null | {
    ownerId: string;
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
  me: { id: string; name: string; nick: string; score: number; place: number; scrape: ScrapeInfo };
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
  | { type: 'retryScrape'; playerId: string; fresh: boolean; headful: boolean }
  | { type: 'start' }
  | { type: 'next' }
  | { type: 'revealNow' }
  | { type: 'pause' }
  | { type: 'skip' }
  | { type: 'end' }
  /** Только в режиме заглушки: тестовые игроки, которые голосуют сами. */
  | { type: 'addBots' };

// ─── Сокет-события ─────────────────────────────────────────────────

export type Ack<T> = (res: { ok: true; data: T } | { ok: false; error: string }) => void;

export interface ClientToServer {
  'clock:ping': (cb: (serverNow: number) => void) => void;
  'host:create': (cb: Ack<{ code: string; hostToken: string }>) => void;
  'host:attach': (p: { code: string; hostToken: string }, cb: Ack<null>) => void;
  'host:action': (p: { code: string; hostToken: string; action: HostAction }, cb: Ack<null>) => void;
  'board:attach': (p: { code: string }, cb: Ack<null>) => void;
  'board:playing': (p: { code: string; index: number }) => void;
  'player:join': (
    p: { code: string; name: string; nick: string },
    cb: Ack<{ playerId: string; token: string }>,
  ) => void;
  'player:rejoin': (p: { code: string; token: string }, cb: Ack<{ playerId: string }>) => void;
  'player:vote': (p: { code: string; token: string; targetId: string; clientAt: number }, cb: Ack<null>) => void;
}

export interface ServerToClient {
  view: (v: View) => void;
  kicked: () => void;
}

/** Ник в любом виде (`@Nick`, ссылка на профиль) → `nick`. Та же логика, что в скрапере. */
export function normalizeNick(raw: string): string {
  let text = raw.trim();
  const m = /tiktok\.com\/@([^/?#\s]+)/i.exec(text);
  if (m?.[1]) text = m[1];
  return text.replace(/^@+/, '').trim().toLowerCase();
}

export const GAME_TITLE = 'Чей репост?';
