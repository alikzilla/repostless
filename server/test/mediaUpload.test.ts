import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Post } from '@rg/shared';
import { MediaUploader } from '../src/mediaUpload.js';

function setup(failing: string[] = []) {
  const dir = mkdtempSync(path.join(tmpdir(), 'rg-media-'));
  const photo = (id: string, count: number) => {
    mkdirSync(path.join(dir, 'media', id), { recursive: true });
    const images = Array.from({ length: count }, (_, i) => `media/${id}/${i + 1}.jpg`);
    for (const f of images) writeFileSync(path.join(dir, f), 'x');
    return { id, type: 'photo', images, audio: null } as unknown as Post;
  };
  const stored = new Set<string>();
  const puts: string[] = [];
  let active = 0;
  let peak = 0;
  const fetchFn = (async (url: string, init: RequestInit) => {
    const rel = url.replace('https://site/cache/', '');
    if (init.method === 'HEAD') return new Response(null, { status: stored.has(rel) ? 200 : 404 });
    puts.push(rel);
    peak = Math.max(peak, ++active);
    await new Promise((r) => setTimeout(r, 5));
    active--;
    if (failing.includes(rel)) return new Response('нет', { status: 500 });
    stored.add(rel);
    return new Response('1', { status: 201 });
  }) as unknown as typeof fetch;
  return { photo, stored, puts, peak: () => peak, make: () => new MediaUploader('https://site', 't', dir, () => {}, fetchFn) };
}

describe('заливка фото-постов на сайт', () => {
  it('грузит по несколько файлов сразу, но не больше шести', async () => {
    const { photo, stored, peak, make } = setup();
    await make().upload([photo('a', 10), photo('b', 10)]);
    expect(stored.size).toBe(20);
    expect(peak()).toBe(6);
  });

  it('залитое заранее при входе гостя не грузится снова', async () => {
    const { photo, puts, make } = setup();
    const post = photo('a', 3);
    await make().upload([post]);
    await make().upload([post]);
    expect(puts).toHaveLength(3);
  });

  it('один пост у двух гостей сразу грузится один раз', async () => {
    const { photo, puts, make } = setup();
    const post = photo('a', 3);
    const media = make();
    await Promise.all([media.upload([post]), media.upload([post])]);
    expect(puts).toHaveLength(3);
  });

  it('фото-пост без картинки выпадает, остальные остаются, потом пробуем снова', async () => {
    const failing = ['media/a/2.jpg'];
    const { photo, make } = setup(failing);
    const posts = [photo('a', 3), photo('b', 2), { id: 'v', type: 'video', images: [], audio: null } as unknown as Post];
    const media = make();
    expect((await media.upload(posts)).map((p) => p.id)).toEqual(['b', 'v']);
    failing.length = 0;
    expect((await media.upload(posts)).map((p) => p.id)).toEqual(['a', 'b', 'v']);
  });
});
