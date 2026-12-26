// Профиль по нику для карточки «Это вы?»: открытые страницы TikTok для встраивания, без входа.

import type { ProfileLookup } from '@repostless/shared';

export const NICK = /^[a-z0-9._]{1,32}$/;
const STATE = /<script id="__FRONTITY_CONNECT_STATE__"[^>]*>(.*?)<\/script>/s;

/** Страница `tiktok.com/embed/@ник` → профиль. */
export function parseEmbed(html: string, nick: string): ProfileLookup {
  try {
    const data = (JSON.parse(STATE.exec(html)![1]!) as { source: { data: Record<string, { userInfo?: Record<string, unknown> }> } }).source.data;
    const user = Object.values(data).find((v) => String(v?.userInfo?.['uniqueId'] ?? '').toLowerCase() === nick)?.userInfo;
    if (!user) return { status: 'unknown' };
    // Для несуществующего ника TikTok возвращает только сам ник.
    if (!user['id']) return { status: 'not_found' };
    const avatar = String(user['avatarThumbUrl'] ?? '');
    return {
      status: 'ok',
      nickname: String(user['nickname'] ?? '').slice(0, 100),
      avatar: avatar.startsWith('https://') ? avatar : '',
      followers: typeof user['followerCount'] === 'number' ? user['followerCount'] : null,
      private: user['privateAccount'] === true,
    };
  } catch {
    return { status: 'unknown' };
  }
}

export async function lookupProfile(nick: string, fetchFn: typeof fetch = fetch): Promise<ProfileLookup> {
  try {
    const res = await fetchFn(`https://www.tiktok.com/embed/@${nick}`, { signal: AbortSignal.timeout(6000) });
    return parseEmbed(await res.text(), nick);
  } catch {
    return { status: 'unknown' };
  }
}
