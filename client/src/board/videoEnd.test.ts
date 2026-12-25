import { describe, expect, it } from 'vitest';
import { trackVideoEnd } from './videoEnd';

describe('когда видео доиграет', () => {
  it('ровно идущее видео сообщает о конце один раз и ещё раз, когда пошло по кругу', () => {
    const sent: number[] = [];
    const on = trackVideoEnd((ms) => sent.push(ms));
    for (let t = 0; t <= 30; t++) on(t, 30, t * 1000);
    expect(sent).toEqual([30_000]);
    on(0.4, 30, 30_400);
    for (let t = 1; t <= 30; t++) on(t, 30, 30_000 + t * 1000);
    expect(sent).toEqual([30_000, 0]);
  });

  it('подвисшее видео уточняет оценку', () => {
    const sent: number[] = [];
    const on = trackVideoEnd((ms) => sent.push(ms));
    on(5, 30, 5_000);
    on(5, 30, 6_000);
    on(5, 30, 7_000);
    on(6, 30, 8_000);
    expect(sent).toEqual([25_000, 25_000]);
  });

  it('без длительности молчит', () => {
    const sent: number[] = [];
    trackVideoEnd((ms) => sent.push(ms))(1, 0, 0);
    expect(sent).toEqual([]);
  });
});
