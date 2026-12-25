// Источник репостов и лайков. Игра работает только с интерфейсом RepostSource:
// сейчас это Python-скрапер на этом ноутбуке, потом можно подставить Apify.

import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Post, ScrapeProfile, ScrapeStatus } from '@rg/shared';

export type SourceStatus = Exclude<ScrapeStatus, 'queued' | 'running'>;

export interface ScrapeResult {
  status: SourceStatus;
  /** Репосты и лайки вместе; у каждого поста `kind`. */
  posts: Post[];
  error?: string;
  tookMs: number;
  /** Итог по каждой вкладке профиля. */
  sources?: { reposts?: SourceStatus; likes?: SourceStatus };
  /** Имя и аватар из профиля: для карточки «Это вы?». */
  profile?: ScrapeProfile;
}

export interface SourceOptions {
  headful: boolean;
  /** Профиль узнан раньше, чем собраны вкладки. */
  onProfile?: (profile: ScrapeProfile) => void;
}

export interface RepostSource {
  getReposts(nick: string, opts: SourceOptions): Promise<ScrapeResult>;
}

const PROFILE_PREFIX = 'PROFILE ';

/** Строка скрапера `PROFILE {...}` → профиль; любая другая строка → null. */
export function parseProfileLine(line: string): ScrapeProfile | null {
  if (!line.startsWith(PROFILE_PREFIX)) return null;
  try {
    const json = JSON.parse(line.slice(PROFILE_PREFIX.length)) as Record<string, unknown>;
    if (typeof json['nickname'] !== 'string' || typeof json['avatar'] !== 'string') return null;
    return { nickname: json['nickname'], avatar: json['avatar'] };
  } catch {
    return null;
  }
}

/** `user` из итогового JSON скрапера → профиль. */
function profileOf(user: unknown): ScrapeProfile | undefined {
  if (!user || typeof user !== 'object') return undefined;
  const u = user as Record<string, unknown>;
  if (typeof u['nickname'] !== 'string') return undefined;
  return { nickname: u['nickname'], avatar: typeof u['avatar'] === 'string' ? u['avatar'] : '' };
}

const log = (...a: unknown[]) => console.log('[scraper]', ...a);

export class PythonSource implements RepostSource {
  constructor(private scraperDir: string) {}

  getReposts(nick: string, { headful, onProfile }: SourceOptions): Promise<ScrapeResult> {
    const args = ['run', 'scrape.py', '--user', nick, '--count', '30'];
    if (headful) args.push('--headful');
    // Очередь к браузеру скрапера (до 3 мин), лайки во вкладке, репосты через Apify (до 4 мин),
    // скачивание фото; с окном человек ещё и решает капчу (до 2 мин).
    const timeoutMs = headful ? 720_000 : 540_000;
    return new Promise((resolve) => {
      const started = Date.now();
      const child = spawn('uv', args, { cwd: this.scraperDir, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      let err = '';
      const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
      child.stdout.on('data', (d) => (out += d));
      let partial = '';
      child.stderr.on('data', (d) => {
        err += d;
        // Строка может прийти кусками: разбираем только целые.
        const lines = (partial + String(d)).split('\n');
        partial = lines.pop() ?? '';
        for (const raw of lines) {
          const line = raw.trim();
          if (!line) continue;
          const profile = parseProfileLine(line);
          if (profile) onProfile?.(profile);
          else log(`@${nick}:`, line);
        }
      });
      child.on('error', (e) => {
        clearTimeout(timer);
        resolve({ status: 'error', posts: [], error: `spawn: ${e.message}`, tookMs: Date.now() - started });
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        try {
          const json = JSON.parse(out.trim().split('\n').pop() ?? '');
          resolve({
            status: json.status,
            posts: (json.videos ?? []) as Post[],
            error: json.error ?? undefined,
            tookMs: json.tookMs ?? Date.now() - started,
            sources: json.sources ?? undefined,
            profile: profileOf(json.user),
          });
        } catch {
          resolve({
            status: 'error',
            posts: [],
            error: code === null ? 'timeout' : `exit ${code}: ${err.slice(-200)}`,
            tookMs: Date.now() - started,
          });
        }
      });
    });
  }
}

/** Проверка, что видео встраивается: oEmbed TikTok. Фото-посты показываем сами. */
export async function embeddable(post: Post, fetchFn: typeof fetch = fetch): Promise<boolean> {
  if (post.type === 'photo') return post.images.length > 0;
  const url = `https://www.tiktok.com/oembed?url=${encodeURIComponent(
    `https://www.tiktok.com/@${post.authorUniqueId}/video/${post.id}`,
  )}`;
  try {
    const res = await fetchFn(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return false;
    const json = (await res.json()) as { html?: string };
    return typeof json.html === 'string';
  } catch {
    // Сеть моргнула: лучше оставить видео, на доске есть «Пропустить».
    return true;
  }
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

export async function filterEmbeddable(posts: Post[], fetchFn: typeof fetch = fetch): Promise<Post[]> {
  const ok = await mapLimit(posts, 4, (p) => embeddable(p, fetchFn));
  return posts.filter((_, i) => ok[i]);
}

const HOUR_MS = 60 * 60 * 1000;
/** Найденные репосты платные и собираются заранее: держим две недели, «Обновить» ищет заново. */
export const REPOSTS_TTL_MS = 14 * 24 * HOUR_MS;
/** Закрытый профиль, пустая вкладка, одни лайки: человек может это поменять, проверяем чаще. */
export const OTHER_TTL_MS = 6 * HOUR_MS;

function cacheTtl(result: ScrapeResult): number {
  return result.status === 'ok' && result.posts.some((p) => p.kind !== 'like') ? REPOSTS_TTL_MS : OTHER_TTL_MS;
}

interface CacheEntry {
  savedAt: number;
  result: ScrapeResult;
}

/** Очередь (не больше 3 процессов), кэш (срок в cacheTtl), отсев невстраиваемых. */
export class ScrapeService {
  private running = 0;
  private queue: (() => void)[] = [];
  private inflight = new Map<string, Promise<ScrapeResult>>();

  constructor(
    private source: RepostSource,
    private cacheDir: string,
    private checkEmbeds = true,
    private concurrency = 3,
  ) {}

  private cacheFile(nick: string) {
    // v2: в кэше репосты и лайки вместе; старые файлы (только репосты) не подхватываем.
    return path.join(this.cacheDir, `${nick.replace(/[^a-z0-9._-]/gi, '_')}.v2.json`);
  }

  async cached(nick: string): Promise<ScrapeResult | null> {
    try {
      const entry = JSON.parse(await readFile(this.cacheFile(nick), 'utf8')) as CacheEntry;
      if (Date.now() - entry.savedAt < cacheTtl(entry.result)) return entry.result;
    } catch {
      /* нет кэша */
    }
    return null;
  }

  /** `onStart` зовётся, когда очередь дошла до ника и процесс запущен. */
  get(
    nick: string,
    opts: { fresh?: boolean; headful?: boolean; onStart?: () => void; onProfile?: (p: ScrapeProfile) => void } = {},
  ): Promise<ScrapeResult> {
    const key = nick;
    const existing = this.inflight.get(key);
    if (existing && !opts.headful) {
      if (opts.onProfile) void existing.then((r) => r.profile && opts.onProfile!(r.profile));
      return existing;
    }
    const p = (async () => {
      // При «Обновить» старый файл остаётся: если новый поиск сорвётся, собранное не пропадёт.
      if (!opts.fresh && !opts.headful) {
        const hit = await this.cached(nick);
        if (hit) {
          if (hit.profile) opts.onProfile?.(hit.profile);
          return hit;
        }
      }
      await this.slot();
      opts.onStart?.();
      try {
        const raw = await this.source.getReposts(nick, { headful: !!opts.headful, ...(opts.onProfile ? { onProfile: opts.onProfile } : {}) });
        const result =
          raw.status === 'ok' && this.checkEmbeds
            ? await (async () => {
                const posts = await filterEmbeddable(raw.posts);
                return posts.length ? { ...raw, posts } : { ...raw, status: 'empty' as const, posts };
              })()
            : raw;
        // «Нужен вход» не кэшируем: после входа в TikTok поиск должен пойти заново.
        // Сбой Apify (сеть, лимит) — тоже: иначе ник остался бы без репостов до конца кэша.
        const repostsMissing = result.sources?.reposts === 'login' || result.sources?.reposts === 'error';
        const final = result.status === 'ok' || result.status === 'empty' || result.status === 'private' || result.status === 'not_found';
        if (final && !repostsMissing) {
          await mkdir(this.cacheDir, { recursive: true });
          await writeFile(this.cacheFile(nick), JSON.stringify({ savedAt: Date.now(), result } satisfies CacheEntry));
        }
        return result;
      } finally {
        this.release();
      }
    })();
    this.inflight.set(key, p);
    void p.finally(() => {
      if (this.inflight.get(key) === p) this.inflight.delete(key);
    });
    return p;
  }

  private slot(): Promise<void> {
    if (this.running < this.concurrency) {
      this.running++;
      return Promise.resolve();
    }
    return new Promise((resolve) =>
      this.queue.push(() => {
        this.running++;
        resolve();
      }),
    );
  }

  private release() {
    this.running--;
    this.queue.shift()?.();
  }
}
