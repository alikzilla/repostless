import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Post } from '@rg/shared';
import { prefetch } from '../src/prefetchCore.js';
import { OTHER_TTL_MS, REPOSTS_TTL_MS, ScrapeService, type RepostSource, type ScrapeResult } from '../src/scraper.js';

const repost = { id: '1', type: 'video', kind: 'repost', images: [] } as unknown as Post;
const found: ScrapeResult = { status: 'ok', posts: [repost], tookMs: 1, sources: { reposts: 'ok' } };
const noCredit: ScrapeResult = { status: 'error', posts: [], tookMs: 1, error: 'apify_no_credit', sources: { reposts: 'error' } };

function setup(results: ScrapeResult[]) {
  let calls = 0;
  const dir = mkdtempSync(path.join(tmpdir(), 'rg-cache-'));
  const source: RepostSource = { getReposts: async () => results[Math.min(calls++, results.length - 1)]! };
  /** Состарить всё собранное на `ms`. */
  const age = (ms: number) => {
    for (const f of readdirSync(dir)) {
      const file = path.join(dir, f);
      const entry = JSON.parse(readFileSync(file, 'utf8'));
      writeFileSync(file, JSON.stringify({ ...entry, savedAt: Date.now() - ms }));
    }
  };
  return { service: new ScrapeService(source, dir, false), calls: () => calls, age };
}

describe('репосты, собранные заранее', () => {
  it('живут две недели', async () => {
    const { service, calls, age } = setup([found]);
    await service.get('anya');
    age(REPOSTS_TTL_MS - 60_000);
    await service.get('anya');
    expect(calls()).toBe(1);
    age(REPOSTS_TTL_MS + 1);
    await service.get('anya');
    expect(calls()).toBe(2);
  });

  it('закрытый профиль перепроверяем через 6 часов', async () => {
    const { service, calls, age } = setup([{ status: 'private', posts: [], tookMs: 1 }]);
    await service.get('anya');
    age(OTHER_TTL_MS + 1);
    await service.get('anya');
    expect(calls()).toBe(2);
  });

  it('сорвавшееся «Обновить» их не стирает', async () => {
    const { service } = setup([found, noCredit]);
    await service.get('anya');
    expect((await service.get('anya', { fresh: true })).status).toBe('error');
    expect((await service.get('anya')).posts).toHaveLength(1);
  });

  it('prefetch пропускает собранных и останавливается, когда кончились деньги Apify', async () => {
    const { service, calls } = setup([found, noCredit]);
    await service.get('anya');
    const lines = await prefetch(service, ['anya', 'b', 'c', 'd'], 1);
    expect(calls()).toBe(2);
    expect(lines.map((l) => l.outcome)).toEqual(['cached', 'failed', 'skipped', 'skipped']);
  });
});
