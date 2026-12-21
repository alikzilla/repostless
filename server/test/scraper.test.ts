import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ScrapeProfile } from '@rg/shared';
import { parseProfileLine, ScrapeService, type RepostSource, type ScrapeResult } from '../src/scraper.js';

describe('профиль из скрапера', () => {
  it('строка PROFILE разбирается в имя и аватар', () => {
    expect(parseProfileLine('PROFILE {"uniqueId":"a","nickname":"Аня","avatar":"u"}')).toEqual({ nickname: 'Аня', avatar: 'u' });
  });
  it('обычный лог и битый JSON — не профиль', () => {
    expect(parseProfileLine('[scraper] профиль: ok')).toBeNull();
    expect(parseProfileLine('PROFILE {битый')).toBeNull();
  });
  it('профиль приходит и из кэша', async () => {
    const profile: ScrapeProfile = { nickname: 'Аня', avatar: 'u' };
    const source: RepostSource = {
      async getReposts(_nick, opts): Promise<ScrapeResult> {
        opts.onProfile?.(profile);
        return { status: 'empty', posts: [], tookMs: 1, profile };
      },
    };
    const service = new ScrapeService(source, mkdtempSync(path.join(tmpdir(), 'rg-cache-')), false);
    const seen: ScrapeProfile[] = [];
    await service.get('anya', { onProfile: (p) => seen.push(p) });
    await service.get('anya', { onProfile: (p) => seen.push(p) });
    expect(seen).toEqual([profile, profile]);
  });
});
