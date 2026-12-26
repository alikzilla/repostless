// Repostless на Cloudflare: Worker отдаёт собранный клиент, API, WebSocket комнат
// и картинки фото-постов.

import { isRoomCode, ROOM_CODE_ALPHABET } from '@repostless/shared';
import { MEDIA_PATH } from '../collected.js';
import { lookupProfile, NICK } from '../profile.js';
import { clientKey } from '../limits.js';
import { mediaOf, playedOf, roomOf, type Env } from './env.js';

export { RoomObject } from './RoomObject.js';
export { PlayedObject } from './PlayedObject.js';
export { MediaObject } from './MediaObject.js';

/** Сколько раз пробуем новый код, если выпал занятый. */
const CODE_ATTEMPTS = 20;

function roomCode(): string {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => ROOM_CODE_ALPHABET[b % ROOM_CODE_ALPHABET.length]).join('');
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });
}

/** Пропустить ли запрос с этого адреса. На своём компьютере не считаем. */
async function allowed(limit: RateLimit | undefined, request: Request, url: URL): Promise<boolean> {
  if (!limit || url.hostname === 'localhost') return true;
  return (await limit.limit({ key: clientKey(request.headers.get('cf-connecting-ip') ?? '') })).success;
}

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/avif'];
const AUDIO_TYPES = ['audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/x-m4a'];
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_AUDIO_BYTES = 15 * 1024 * 1024;

/** Комнату может создать кто угодно, поэтому берём только картинки и звук, ограниченного размера и числа. */
async function hostUpload(request: Request, env: Env, code: string, rel: string): Promise<Response> {
  if (!isRoomCode(code) || !MEDIA_PATH.test(rel)) return new Response('Not found', { status: 404 });
  const audio = rel.endsWith('/audio');
  const type = request.headers.get('content-type')?.split(';')[0]?.trim() ?? '';
  if (!(audio ? AUDIO_TYPES : IMAGE_TYPES).includes(type)) return new Response('Не тот тип файла', { status: 415 });
  const max = audio ? MAX_AUDIO_BYTES : MAX_IMAGE_BYTES;
  if (Number(request.headers.get('content-length') ?? 0) > max) return new Response('Файл слишком большой', { status: 413 });
  const body = await request.arrayBuffer();
  if (body.byteLength > max) return new Response('Файл слишком большой', { status: 413 });
  const room = await roomOf(env, code).allowMedia(request.headers.get('x-host-token') ?? '', body.byteLength);
  if (room === 'denied') return new Response('Нет доступа ведущего', { status: 403 });
  if (room === 'full') return new Response('В комнате уже слишком много картинок', { status: 413 });
  return mediaOf(env).fetch(`https://media/${encodeURIComponent(rel)}`, { method: 'PUT', headers: { 'content-type': type }, body });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    // Участник комнаты: /ws/<код>.
    if (path.startsWith('/ws/')) {
      const code = path.slice('/ws/'.length).toUpperCase();
      if (!isRoomCode(code)) return new Response('Комната не найдена', { status: 404 });
      if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') return new Response('Нужен WebSocket', { status: 426 });
      if (!(await allowed(env.JOIN_LIMIT, request, url))) return new Response('Слишком много подключений', { status: 429 });
      return roomOf(env, code).fetch(request);
    }

    // Новая комната.
    if (path === '/api/rooms' && request.method === 'POST') {
      if (!(await allowed(env.ROOMS_LIMIT, request, url))) return json({ error: 'Слишком много новых комнат. Подождите минуту' }, 429);
      if (url.hostname !== 'localhost' && !(await playedOf(env).allowRoom(clientKey(request.headers.get('cf-connecting-ip') ?? '')))) {
        return json({ error: 'На сегодня новые комнаты закончились. Попробуйте завтра' }, 429);
      }
      for (let attempt = 0; attempt < CODE_ATTEMPTS; attempt++) {
        const code = roomCode();
        const hostToken = crypto.randomUUID().replace(/-/g, '');
        if (await roomOf(env, code).create(code, hostToken)) return json({ code, hostToken });
      }
      return json({ error: 'Не удалось подобрать свободный код комнаты' }, 503);
    }

    // Картинки и музыка фото-постов от расширения ведущего: /api/rooms/<код>/media/<id>/<номер|audio>.
    const upload = /^\/api\/rooms\/([A-Z]{4})\/(media)\/(\d+\/\w+)$/.exec(path);
    if (upload && request.method === 'PUT' && !(await allowed(env.UPLOAD_LIMIT, request, url))) return new Response('Слишком часто', { status: 429 });
    if (upload && request.method === 'PUT') return hostUpload(request, env, upload[1]!, `media/${upload[1]}/${upload[3]}`);

    // Гость проверяет свой ник: имя и аватар для карточки «Это вы?».
    if (path.startsWith('/api/profile/')) {
      const nick = path.slice('/api/profile/'.length).toLowerCase();
      if (!(await allowed(env.PROFILE_LIMIT, request, url))) return json({ status: 'unknown' }, 429);
      return json(NICK.test(nick) ? await lookupProfile(nick) : { status: 'not_found' });
    }

    // Картинки и музыка фото-постов: /cache/media/<id>/<файл>.
    if (path.startsWith('/cache/media/')) {
      const rel = path.slice('/cache/'.length);
      if (rel.includes('..')) return new Response('Not found', { status: 404 });
      if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405 });
      return mediaOf(env).fetch(`https://media/${encodeURIComponent(rel)}`, {
        method: request.method,
        headers: request.headers,
      });
    }

    // Всё остальное — собранный клиент.
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
