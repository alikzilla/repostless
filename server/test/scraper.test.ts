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

describe('вход в TikTok', () => {
  function counting(result: ScrapeResult) {
    let calls = 0;
    const source: RepostSource = {
      async getReposts(): Promise<ScrapeResult> {
        calls++;
        return result;
      },
    };
    return { source, calls: () => calls };
  }

  it('итог «нужен вход» не кэшируется: после входа поиск пойдёт заново', async () => {
    const { source, calls } = counting({ status: 'login', posts: [], tookMs: 1, sources: { reposts: 'login', likes: 'private' } });
    const service = new ScrapeService(source, mkdtempSync(path.join(tmpdir(), 'rg-cache-')), false);
    await service.get('anya');
    await service.get('anya');
    expect(calls()).toBe(2);
  });

  it('лайков нет, а репостам нужен вход — тоже не кэшируем', async () => {
    const { source, calls } = counting({ status: 'empty', posts: [], tookMs: 1, sources: { reposts: 'login', likes: 'empty' } });
    const service = new ScrapeService(source, mkdtempSync(path.join(tmpdir(), 'rg-cache-')), false);
    await service.get('anya');
    await service.get('anya');
    expect(calls()).toBe(2);
  });
});
