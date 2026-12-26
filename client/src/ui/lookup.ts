import type { ProfileLookup } from '@repostless/shared';

/**
 * Профиль по нику. Обычно отвечает наш сайт; если TikTok его не пустил,
 * телефон сам спрашивает открытый oEmbed: там есть имя, но нет аватара.
 */
export async function lookup(nick: string): Promise<ProfileLookup> {
  const get = async (url: string) => {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(String(res.status));
    return res.json() as Promise<unknown>;
  };
  try {
    const p = (await get(`/api/profile/${encodeURIComponent(nick)}`)) as ProfileLookup;
    if (p.status !== 'unknown') return p;
  } catch {
    // пробуем напрямую
  }
  try {
    const o = (await get(`https://www.tiktok.com/oembed?url=${encodeURIComponent(`https://www.tiktok.com/@${nick}`)}`)) as { author_name?: string };
    if (o.author_name) return { status: 'ok', nickname: o.author_name, avatar: '', followers: null, private: false };
  } catch {
    // не ответил: человек проверит ник сам
  }
  return { status: 'unknown' };
}
