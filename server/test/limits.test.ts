import { describe, expect, it } from 'vitest';
import { Bucket, clientKey, oldestToFree } from '../src/limits.js';

describe('ограничения', () => {
  it('IPv6 считается по подсети /64, IPv4 — целиком', () => {
    expect(clientKey('203.0.113.7')).toBe('203.0.113.7');
    expect(clientKey('2001:db8:1:2:aaaa::1')).toBe(clientKey('2001:0db8:1:2:bbbb:cccc:dddd:eeee'));
    expect(clientKey('2001:db8:1:2::1')).not.toBe(clientKey('2001:db8:1:3::1'));
    expect(clientKey('::1')).toBe('0:0:0:0');
  });
  it('всплеск сообщений проходит, поток — нет, через паузу снова можно', () => {
    const b = new Bucket(3, 1, 0);
    expect([b.take(0), b.take(0), b.take(0), b.take(0)]).toEqual([true, true, true, false]);
    expect(b.take(1000)).toBe(true);
    expect(b.take(1000)).toBe(false);
  });
  it('вытесняет ровно столько старых файлов, сколько нужно', () => {
    const files = [{ size: 5 }, { size: 5 }, { size: 5 }];
    expect(oldestToFree(files, 6)).toHaveLength(2);
    expect(oldestToFree(files, 0)).toHaveLength(0);
    expect(oldestToFree(files, 99)).toHaveLength(3);
  });
});
