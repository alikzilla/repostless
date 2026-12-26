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
const found = { status: 'ok', posts: [{ id: '1', kind: 'repost' }] } as unknown as CollectedOutcome;

describe('память найденных репостов', () => {
  it('помнит две недели, потом забывает', () => {
    const s = memory();
    remember(s, 'anya', found, 0);
    expect(recall(s, 'anya', FOUND_TTL_MS - 1)).toEqual(found);
    expect(recall(s, 'anya', FOUND_TTL_MS)).toBeNull();
    forgetOld(s, FOUND_TTL_MS);
    expect(s.size()).toBe(2);
  });

  it('неудачный сбор и одни лайки не запоминает', () => {
    const s = memory();
    remember(s, 'a', { status: 'private', posts: [] }, 0);
    remember(s, 'b', { status: 'ok', posts: [{ id: '1', kind: 'like' }] } as unknown as CollectedOutcome, 0);
    expect(recall(s, 'a', 1) ?? recall(s, 'b', 1)).toBeNull();
  });
});
