// Ограничения: бесплатный тариф Cloudflare общий на весь аккаунт, один скрипт не должен его выбрать.

/** Новых комнат в сутки с одного адреса и на весь сайт. */
export const ROOMS_PER_DAY = 30;
export const ROOMS_PER_DAY_TOTAL = 400;
/** Фото-посты одной комнаты. Семь человек занимают около 50 МБ. */
export const ROOM_MEDIA_BYTES = 120 * 1024 * 1024;
export const ROOM_MEDIA_FILES = 2000;
/** Всё хранилище картинок: бесплатный предел 1 ГБ, дальше вытесняем самое старое. */
export const MEDIA_BYTES = 800 * 1024 * 1024;

export const dayOf = (now: number): string => new Date(now).toISOString().slice(0, 10);

/** Адрес гостя для счёта. У IPv6 берём подсеть /64: внутри неё адреса меняют бесплатно. */
export function clientKey(ip: string): string {
  if (!ip.includes(':')) return ip;
  const [head = '', tail] = ip.toLowerCase().split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const zeros = tail === undefined ? [] : Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0');
  return [...left, ...zeros, ...right].slice(0, 4).map((x) => x.replace(/^0+(?=.)/, '')).join(':');
}

/** Ведро сообщений одного соединения: короткий всплеск можно, поток — нет. */
export class Bucket {
  private tokens: number;
  constructor(
    private readonly burst: number,
    private readonly perSecond: number,
    private at: number,
  ) {
    this.tokens = burst;
  }
  take(now: number): boolean {
    this.tokens = Math.min(this.burst, this.tokens + (Math.max(0, now - this.at) / 1000) * this.perSecond);
    this.at = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}

/** Что стереть, чтобы освободить `need` байт. Файлы идут от старых к новым. */
export function oldestToFree<T extends { size: number }>(files: Iterable<T>, need: number): T[] {
  const out: T[] = [];
  for (const f of files) {
    if (need <= 0) break;
    out.push(f);
    need -= f.size;
  }
  return out;
}
