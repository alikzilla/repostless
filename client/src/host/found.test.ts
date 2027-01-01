import { describe, expect, it } from 'vitest';
import type { CollectedOutcome } from '@repostless/shared';
import { FOUND_TTL_MS, forgetOld, recall, remember, type Store } from './found';

const memory = (): Store & { size(): number } => {
  const data = new Map<string, string>();
  return {
    get: <T,>(k: string) => JSON.parse(data.get(k) ?? 'null') as T | null,
    set: (k, v) => void data.set(k, JSON.stringify(v)),
    size: () => [...data.values()].join('').length,
  };
};
const limits = { reposts: 20, likes: 10 };
const found = { status: 'ok', posts: [{ id: '1', kind: 'repost' }] } as unknown as CollectedOutcome;

describe('память найденных репостов', () => {
  it('помнит две недели, потом забывает', () => {
    const s = memory();
    remember(s, 'anya', found, limits, 0);
    expect(recall(s, 'anya', limits, FOUND_TTL_MS - 1)).toEqual(found);
    expect(recall(s, 'anya', limits, FOUND_TTL_MS)).toBeNull();
    forgetOld(s, FOUND_TTL_MS);
    expect(s.size()).toBe(2);
  });

  it('неудачный сбор и одни лайки не запоминает', () => {
    const s = memory();
    remember(s, 'a', { status: 'private', posts: [] }, limits, 0);
    remember(s, 'b', { status: 'ok', posts: [{ id: '1', kind: 'like' }] } as unknown as CollectedOutcome, limits, 0);
    expect(recall(s, 'a', limits, 1) ?? recall(s, 'b', limits, 1)).toBeNull();
  });

  it('если теперь нужно больше, чем собирали, просит собрать заново', () => {
    const s = memory();
    remember(s, 'anya', found, limits, 0);
    expect(recall(s, 'anya', { reposts: 10, likes: 0 }, 1)).toEqual(found);
    expect(recall(s, 'anya', { reposts: 25, likes: 10 }, 1)).toBeNull();
    expect(recall(s, 'anya', { reposts: 20, likes: 15 }, 1)).toBeNull();
    // Новый сбор сорвался: берём что есть.
    expect(recall(s, 'anya', undefined, 1)).toEqual(found);
  });

  it('собранное до появления настройки считается полным', () => {
    const s = memory();
    s.set('rg:found', { anya: { at: 0, outcome: found } });
    expect(recall(s, 'anya', { reposts: 40, likes: 40 }, 1)).toEqual(found);
  });
});
