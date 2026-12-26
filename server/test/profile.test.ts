import { describe, expect, it } from 'vitest';
import { lookupProfile, parseEmbed } from '../src/profile.js';

const page = (userInfo: object) =>
  `<html><script id="__FRONTITY_CONNECT_STATE__" type="application/json">${JSON.stringify({ source: { data: { '/embed/@anya': { userInfo } } } })}</script></html>`;

describe('профиль по нику', () => {
  it('имя, аватар, подписчики и закрытость', () => {
    const user = { id: '1', uniqueId: 'Anya', nickname: 'Аня', avatarThumbUrl: 'https://cdn/a.jpg', followerCount: 62, privateAccount: true };
    expect(parseEmbed(page(user), 'anya')).toEqual({ status: 'ok', nickname: 'Аня', avatar: 'https://cdn/a.jpg', followers: 62, private: true });
  });
  it('нет такого ника', () => {
    expect(parseEmbed(page({ uniqueId: 'anya' }), 'anya')).toEqual({ status: 'not_found' });
  });
  it('капча, чужая страница или обрыв — не знаем, а не «нет такого»', async () => {
    expect(parseEmbed('<html>captcha</html>', 'anya')).toEqual({ status: 'unknown' });
    expect(parseEmbed(page({ id: '1', uniqueId: 'other' }), 'anya')).toEqual({ status: 'unknown' });
    const broken = (async () => Promise.reject(new Error('net'))) as unknown as typeof fetch;
    expect(await lookupProfile('anya', broken)).toEqual({ status: 'unknown' });
  });
});
