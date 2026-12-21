import { describe, expect, it } from 'vitest';
import { ReactionClock } from './reaction';

describe('время реакции на телефоне', () => {
  it('копит только время, пока кнопки горят', () => {
    const c = new ReactionClock();
    c.set(true, 1000);
    c.set(false, 1600);
    c.set(true, 9000);
    expect(c.read(9400)).toBe(1000);
  });
  it('null, если кнопки не горели', () => {
    expect(new ReactionClock().read(5000)).toBeNull();
  });
  it('reset начинает раунд заново', () => {
    const c = new ReactionClock();
    c.set(true, 0);
    c.reset();
    expect(c.read(500)).toBeNull();
  });
});
