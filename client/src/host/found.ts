// Память браузера ведущего: найденные репосты живут две недели, чтобы не ходить в TikTok зря.

import type { CollectedOutcome } from '@repostless/shared';

const KEY = 'rg:found';
/** Картинки фото-постов лежат на сайте 15 дней, поэтому дольше двух недель не держим. */
export const FOUND_TTL_MS = 14 * 24 * 60 * 60 * 1000;
/** Ник занимает около 60 КБ, а localStorage вмещает 5 МБ. */
const MAX_NICKS = 30;

export interface Store {
  get<T>(key: string): T | null;
  set(key: string, value: unknown): void;
}
type Found = Record<string, { at: number; outcome: CollectedOutcome }>;

export function recall(store: Store, nick: string, now = Date.now()): CollectedOutcome | null {
  const hit = store.get<Found>(KEY)?.[nick];
  return hit && now - hit.at < FOUND_TTL_MS ? hit.outcome : null;
}

/** Запоминаем только удачный сбор: закрытый профиль человек может открыть в любой момент. */
export function remember(store: Store, nick: string, outcome: CollectedOutcome, now = Date.now()): void {
  if (outcome.status !== 'ok' || !outcome.posts.some((p) => p.kind !== 'like')) return;
  save(store, { ...store.get<Found>(KEY), [nick]: { at: now, outcome } }, now);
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
