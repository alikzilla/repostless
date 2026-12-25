// Картинки и музыка фото-постов: с ноутбука на сайт, чтобы их видели телефоны где угодно.

import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Post } from '@rg/shared';
import { mapLimit } from './scraper.js';

const CONTENT_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.heic': 'image/heic',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
};

/** Сколько файлов грузим сразу. */
const PARALLEL = 6;

export class MediaUploader {
  /** Файлы, которые уже на сайте или грузятся прямо сейчас. */
  private done = new Map<string, Promise<void>>();

  constructor(
    private site: string,
    private token: string,
    private cacheDir: string,
    private log: (message: string) => void = () => {},
    private fetchFn: typeof fetch = fetch,
  ) {}

  /** Залить файлы постов. Возвращает посты, которые можно показывать. */
  async upload(posts: Post[]): Promise<Post[]> {
    const filesOf = (post: Post) => [...post.images, ...(post.audio ? [post.audio] : [])];
    const errors = new Map<string, Error>();
    await mapLimit([...new Set(posts.flatMap(filesOf))], PARALLEL, async (rel) => {
      try {
        await this.file(rel);
      } catch (e) {
        errors.set(rel, e as Error);
      }
    });
    return posts.filter((post) => {
      const failed = filesOf(post).find((rel) => errors.has(rel));
      // Без картинок фото-пост не показать: лучше без него, чем с пустым экраном.
      if (!failed || post.type !== 'photo') return true;
      this.log(`пост ${post.id} без картинок на сайте, пропускаю: ${errors.get(failed)!.message}`);
      return false;
    });
  }

  private file(rel: string): Promise<void> {
    if (!rel.startsWith('media/')) return Promise.resolve();
    let job = this.done.get(rel);
    if (!job) {
      job = this.send(rel);
      this.done.set(rel, job);
      // Не вышло — в следующий раз пробуем снова.
      job.catch(() => this.done.delete(rel));
    }
    return job;
  }

  private async send(rel: string): Promise<void> {
    const url = `${this.site}/cache/${rel.split('/').map(encodeURIComponent).join('/')}`;
    const head = await this.fetchFn(url, { method: 'HEAD' });
    if (head.ok) return;
    const file = path.join(this.cacheDir, rel);
    const size = (await stat(file)).size;
    const res = await this.fetchFn(url, {
      method: 'PUT',
      headers: {
        authorization: `Bearer ${this.token}`,
        'content-type': CONTENT_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
      },
      body: await readFile(file),
    });
    if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
    this.log(`залил ${rel} (${Math.round(size / 1024)} КБ)`);
  }
}
