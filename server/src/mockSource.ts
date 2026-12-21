// Источник-заглушка для проверки игры без TikTok: `SCRAPER=mock`.
// Ник определяет результат: `private…`, `empty…`, `captcha…`, `login…`, `few…` — соответствующие случаи,
// `nolikes…` — лайки скрыты, `onlylikes…` — скрыты репосты, `missing…` — такого ника нет;
// в нике есть `video` — первый пост будет настоящим видео TikTok;
// остальные получают 6 репостов и 4 лайка: из демо-набора настоящих видео (data/cache/demo.json, `uv run demo.py`),
// а если его нет — фото-карусели с картинками-заглушками.

import { existsSync, readFileSync } from 'node:fs';
import type { Post } from '@rg/shared';
import type { RepostSource, ScrapeResult, SourceOptions } from './scraper.js';

/** Настоящее публичное видео из документации TikTok Embed Player. */
const REAL_VIDEO = { id: '6718335390845095173', author: 'scout2015' };

function hash(s: string): number {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

const CAPTIONS = [
  'когда сказал «последняя серия» в 3 ночи',
  'мой кот в понедельник утром',
  'POV: ты объясняешь маме, что такое TikTok',
  'рецепт, который никто не повторит',
  'это я на паре по матану',
  'лучший звук этого года 🔥',
  'когда друзья позвали «на часик»',
  'Алматы зимой be like',
];
const SONGS = ['original sound', 'Lo-fi chill — beats', 'Скриптонит — Вечеринка', 'Ninety One — Mooz', 'phonk drift 2026'];

export function mockPosts(nick: string, n: number): Post[] {
  const seed = hash(nick);
  return Array.from({ length: n }, (_, i) => {
    const s = (seed + i * 7919) >>> 0;
    const isRealVideo = i === 0 && nick.includes('video');
    const id = isRealVideo ? REAL_VIDEO.id : `mock-${nick}-${i}`;
    const imgs = 2 + (s % 3);
    return {
      id,
      type: isRealVideo ? 'video' : 'photo',
      images: isRealVideo ? [] : Array.from({ length: imgs }, (_, k) => `mock/${(s + k) % 997}.svg`),
      audio: null,
      authorUniqueId: isRealVideo ? REAL_VIDEO.author : `author_${s % 1000}`,
      authorNickname: isRealVideo ? 'Scout' : `Автор ${s % 1000}`,
      authorAvatar: '',
      desc: CAPTIONS[s % CAPTIONS.length]!,
      musicTitle: SONGS[s % SONGS.length]!,
      cover: '',
      createTime: 1_790_000_000 - i * 3600,
      stats: { likes: (s % 900_000) + 1000, comments: s % 9000, saves: s % 40_000, shares: s % 12_000 },
    } satisfies Post;
  });
}

export class MockSource implements RepostSource {
  private demo: Post[] | null = null;
  private assigned = new Map<string, number>();

  /** `demoFile` — набор настоящих публичных видео из `scraper/demo.py`; без него — картинки-заглушки. */
  constructor(
    private delayMs = 1500,
    demoFile?: string,
  ) {
    if (demoFile && existsSync(demoFile)) {
      try {
        this.demo = JSON.parse(readFileSync(demoFile, 'utf8')) as Post[];
        console.log(`[mock] демо-набор: ${this.demo.length} настоящих постов TikTok`);
      } catch {
        this.demo = null;
      }
    }
  }

  /** Каждому нику — свой кусок демо-набора, без пересечений с другими. */
  private demoPosts(nick: string, n: number): Post[] | null {
    if (!this.demo?.length) return null;
    let slot = this.assigned.get(nick);
    if (slot === undefined) {
      slot = this.assigned.size;
      this.assigned.set(nick, slot);
    }
    const start = (slot * n) % this.demo.length;
    return Array.from({ length: n }, (_, i) => this.demo![(start + i) % this.demo!.length]!);
  }

  async getReposts(nick: string, opts?: SourceOptions): Promise<ScrapeResult> {
    if (nick.startsWith('missing')) {
      await new Promise((r) => setTimeout(r, Math.min(500, this.delayMs)));
      return { status: 'not_found', posts: [], error: 'status_code_10221', tookMs: 1 };
    }
    // Профиль заглушка «узнаёт» быстро, как настоящий скрапер после загрузки страницы.
    const profile = { nickname: nick.charAt(0).toUpperCase() + nick.slice(1), avatar: '' };
    setTimeout(() => opts?.onProfile?.(profile), Math.min(500, this.delayMs));
    await new Promise((r) => setTimeout(r, this.delayMs + (hash(nick) % 1500)));
    if (nick.startsWith('private'))
      return { status: 'private', posts: [], error: 'reposts_hidden', tookMs: 1, sources: { reposts: 'private', likes: 'private' }, profile };
    if (nick.startsWith('login'))
      return { status: 'login', posts: [], error: 'reposts:tab_missing', tookMs: 1, sources: { reposts: 'login', likes: 'private' }, profile };
    if (nick.startsWith('empty')) return { status: 'empty', posts: [], tookMs: 1, sources: { reposts: 'empty', likes: 'empty' }, profile };
    if (nick.startsWith('captcha')) return { status: 'captcha', posts: [], error: 'captcha', tookMs: 1 };
    const few = nick.startsWith('few');
    const nReposts = nick.startsWith('onlylikes') ? 0 : few ? 2 : 6;
    const nLikes = nick.startsWith('nolikes') || few ? 0 : 4;
    const all = this.demoPosts(nick, 10) ?? mockPosts(nick, 10);
    const posts: Post[] = [
      ...all.slice(0, nReposts).map((p) => ({ ...p, kind: 'repost' as const })),
      ...all.slice(6, 6 + nLikes).map((p) => ({ ...p, kind: 'like' as const })),
    ];
    return {
      status: 'ok',
      posts,
      profile,
      tookMs: 1,
      sources: { reposts: nReposts ? 'ok' : 'private', likes: nick.startsWith('nolikes') ? 'private' : 'ok' },
    };
  }
}
