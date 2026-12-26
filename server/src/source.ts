// Источник постов демо-режима. В настоящей игре репосты приносит расширение Chrome (см. collected.ts).

import type { Post, ScrapeProfile, ScrapeStatus } from '@rg/shared';

export type SourceStatus = Exclude<ScrapeStatus, 'queued' | 'running'>;

export interface ScrapeResult {
  status: SourceStatus;
  /** Репосты и лайки вместе; у каждого поста `kind`. */
  posts: Post[];
  error?: string;
  /** Итог по каждой вкладке профиля. */
  sources?: { reposts?: SourceStatus; likes?: SourceStatus };
  /** Имя и аватар из профиля: для карточки «Это вы?». */
  profile?: ScrapeProfile;
}

export interface SourceOptions {
  /** Профиль узнан раньше, чем собраны вкладки. */
  onProfile?: (profile: ScrapeProfile) => void;
}

export async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (i < items.length) {
        const idx = i++;
        out[idx] = await fn(items[idx]!);
      }
    }),
  );
  return out;
}
