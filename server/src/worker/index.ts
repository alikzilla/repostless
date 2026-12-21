// Repostless на Cloudflare: Worker отдаёт собранный клиент, API, WebSocket комнат,
// соединение с ноутбуком ведущего и картинки фото-постов.

import { isRoomCode, ROOM_CODE_ALPHABET } from '@rg/shared';
import { mockSvg } from '../mockSvg.js';
import { agentOf, mediaOf, roomOf, type Env } from './env.js';

export { RoomObject } from './RoomObject.js';
export { AgentObject } from './AgentObject.js';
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

const isLocal = (url: URL) => url.hostname === 'localhost' || url.hostname === '127.0.0.1';

/** Сравнение секретов без утечки по времени. */
function sameSecret(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Пускать ли ноутбук ведущего. На сайте нужен секрет AGENT_TOKEN. Локально
 * (`npm run dev`, `npm start`) без секрета пускаем только с этого же компьютера.
 */
function agentAllowed(request: Request, env: Env, url: URL): string | null {
  const given = url.searchParams.get('token') ?? request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  if (env.AGENT_TOKEN) return sameSecret(given, env.AGENT_TOKEN) ? null : 'Неверный AGENT_TOKEN';
  if (isLocal(url)) return null;
  return 'На сайте не задан секрет AGENT_TOKEN (см. docs/DEPLOY.md)';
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
      return roomOf(env, code).fetch(request);
    }

    // Ноутбук ведущего: /agent.
    if (path === '/agent') {
      const denied = agentAllowed(request, env, url);
      if (denied) return new Response(denied, { status: 401 });
      if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') return new Response('Нужен WebSocket', { status: 426 });
      return agentOf(env).fetch(request);
    }

    // Новая комната.
    if (path === '/api/rooms' && request.method === 'POST') {
      for (let attempt = 0; attempt < CODE_ATTEMPTS; attempt++) {
        const code = roomCode();
        const hostToken = crypto.randomUUID().replace(/-/g, '');
        if (await roomOf(env, code).create(code, hostToken)) return json({ code, hostToken });
      }
      return json({ error: 'Не удалось подобрать свободный код комнаты' }, 503);
    }

    // Адрес для QR и состояние ноутбука.
    if (path === '/api/info') {
      const agent = await agentOf(env).status();
      // Локально QR должен вести на адрес ноутбука в Wi-Fi, а не на localhost.
      const publicUrl = isLocal(url) && agent.lanUrl ? agent.lanUrl : url.origin;
      return json({ publicUrl, mock: agent.mock, agentOnline: agent.online });
    }

    // Картинки-заглушки демо-режима.
    const mock = /^\/cache\/mock\/(\d+)\.svg$/.exec(path);
    if (mock) return new Response(mockSvg(Number(mock[1]) || 0), { headers: { 'content-type': 'image/svg+xml' } });

    // Картинки и музыка фото-постов: /cache/media/<id>/<файл>.
    if (path.startsWith('/cache/media/')) {
      const rel = path.slice('/cache/'.length);
      if (rel.includes('..')) return new Response('Not found', { status: 404 });
      if (request.method === 'PUT') {
        const denied = agentAllowed(request, env, url);
        if (denied) return new Response(denied, { status: 401 });
      } else if (request.method !== 'GET' && request.method !== 'HEAD') {
        return new Response('Method not allowed', { status: 405 });
      }
      return mediaOf(env).fetch(`https://media/${encodeURIComponent(rel)}`, {
        method: request.method,
        headers: request.headers,
        ...(request.method === 'PUT' ? { body: request.body } : {}),
      });
    }

    // Всё остальное — собранный клиент.
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
