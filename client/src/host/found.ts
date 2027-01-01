// Память браузера ведущего: найденные репосты живут две недели, чтобы не ходить в TikTok зря.

import type { CollectedOutcome, CollectLimits } from '@repostless/shared';

const KEY = 'rg:found';
/** Картинки фото-постов лежат на сайте 15 дней, поэтому дольше двух недель не держим. */
export const FOUND_TTL_MS = 14 * 24 * 60 * 60 * 1000;
/** Ник занимает около 60 КБ, а localStorage вмещает 5 МБ. */
const MAX_NICKS = 30;

export interface Store {
  get<T>(key: string): T | null;
  set(key: string, value: unknown): void;
}
type Found = Record<string, { at: number; outcome: CollectedOutcome; limits?: CollectLimits }>;
/** Раньше всегда собирали по 40 с вкладки. */
const OLD_LIMITS: CollectLimits = { reposts: 40, likes: 40 };

/** `want` — сколько нужно сейчас: если прошлый сбор остановили раньше, его не хватит. */
export function recall(store: Store, nick: string, want?: CollectLimits, now = Date.now()): CollectedOutcome | null {
  const hit = store.get<Found>(KEY)?.[nick];
  if (!hit || now - hit.at >= FOUND_TTL_MS) return null;
  const had = hit.limits ?? OLD_LIMITS;
  return want && (had.reposts < want.reposts || had.likes < want.likes) ? null : hit.outcome;
}

/** Запоминаем только удачный сбор: закрытый профиль человек может открыть в любой момент. */
export function remember(store: Store, nick: string, outcome: CollectedOutcome, limits: CollectLimits, now = Date.now()): void {
  if (outcome.status !== 'ok' || !outcome.posts.some((p) => p.kind !== 'like')) return;
  save(store, { ...store.get<Found>(KEY), [nick]: { at: now, outcome, limits } }, now);
}

export function forgetOld(store: Store, now = Date.now()): void {
  const all = store.get<Found>(KEY);
  if (all) save(store, all, now);
}

function save(store: Store, all: Found, now: number): void {
  const fresh = Object.entries(all)
    .filter(([, f]) => now - f.at < FOUND_TTL_MS)
    .sort(([, a], [, b]) => b.at - a.at)
    .slice(0, MAX_NICKS);
  try {
    store.set(KEY, Object.fromEntries(fresh));
  } catch {
    /* память браузера заполнена: в следующий раз соберём заново */
  }
}
