import { describe, expect, it } from 'vitest';
import { isChromium, isHandheld } from './device';

const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
describe('устройство ведущего', () => {
  it('телефон и iPad не подходят, компьютер подходит', () => {
    expect(isHandheld({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', maxTouchPoints: 5 })).toBe(true);
    expect(isHandheld({ userAgent: mac, maxTouchPoints: 5 })).toBe(true);
    expect(isHandheld({ userAgent: mac, maxTouchPoints: 0 })).toBe(false);
  });
  it('Safari — не Chrome', () => {
    expect(isChromium(mac)).toBe(false);
    expect(isChromium('Mozilla/5.0 (Windows NT 10.0) Chrome/146.0.0.0 Safari/537.36')).toBe(true);
  });
});
