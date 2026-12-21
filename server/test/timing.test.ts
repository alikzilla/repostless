import { describe, expect, it } from 'vitest';
import { adjustVoteTime, DEFAULT_RTT_MS, MAX_TRUSTED_RTT_MS, rttOf } from '../src/timing.js';

describe('честная метка голоса', () => {
  it('честная реакция принимается как есть', () => {
    expect(adjustVoteTime({ reactionMs: 800, openedAt: 10_000, receivedAt: 11_200, rttMs: 300 })).toBe(10_800);
  });
  it('реакция не дольше, чем прошло на сервере', () => {
    expect(adjustVoteTime({ reactionMs: 5_000, openedAt: 10_000, receivedAt: 11_000, rttMs: 100 })).toBe(11_000);
  });
  it('жулик выигрывает не больше пинга и запаса', () => {
    // прошло 2000, пинг 200: быстрее 2000 - 200 - 100 = 1700 нельзя
    expect(adjustVoteTime({ reactionMs: 0, openedAt: 10_000, receivedAt: 12_000, rttMs: 200 })).toBe(11_700);
  });
  it('null — нажал, когда кнопки не горели', () => {
    expect(adjustVoteTime({ reactionMs: null, openedAt: 10_000, receivedAt: 11_000, rttMs: 100 })).toBe('early');
  });
  it('старый клиент без reactionMs — время прихода', () => {
    expect(adjustVoteTime({ reactionMs: undefined, openedAt: 10_000, receivedAt: 11_000, rttMs: 100 })).toBe(11_000);
  });
  it('rttOf: минимум, без замеров — DEFAULT_RTT_MS, сверху MAX_TRUSTED_RTT_MS', () => {
    expect(rttOf([300, 120, 500])).toBe(120);
    expect(rttOf([])).toBe(DEFAULT_RTT_MS);
    expect(rttOf([4000, 5000])).toBe(MAX_TRUSTED_RTT_MS);
  });
});
