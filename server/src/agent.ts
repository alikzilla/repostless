// Демо-агент: раздаёт игрокам посты из демо-набора вместо настоящих репостов.
// Для настоящей игры не нужен: репосты собирает расширение в браузере ведущего.
//
//   npm run agent:demo     для сайта из .env (REPOSTLESS_URL, AGENT_TOKEN)
//   npm run demo           вместе с локальным сайтом

import { networkInterfaces } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import qrcode from 'qrcode-terminal';
import type { AgentMessage, ScrapeJob } from '@rg/shared';
import { MediaUploader } from './mediaUpload.js';
import { MockSource } from './mockSource.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
// Адрес сайта и секрет можно один раз записать в .env в корне проекта (он не уходит в git).
try {
  process.loadEnvFile(path.join(ROOT, '.env'));
} catch {
  /* файла нет — берём из окружения */
}
const SITE = (process.env.REPOSTLESS_URL ?? 'http://localhost:8787').replace(/\/+$/, '');
const TOKEN = process.env.AGENT_TOKEN ?? '';
const LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(SITE);

const HEARTBEAT_MS = 20_000;
const SILENCE_LIMIT_MS = 45_000;

const log = (...a: unknown[]) => console.log('[agent]', ...a);

const source = new MockSource(1500, path.join(DATA, 'cache', 'demo.json'));

function lanAddress(): string | null {
  for (const list of Object.values(networkInterfaces()))
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) return a.address;
  return null;
}

/** Локально QR на доске ведёт на адрес ноутбука в Wi-Fi: телефоны не знают про localhost. */
function lanUrl(): string | null {
  if (!LOCAL) return null;
  const ip = lanAddress();
  if (!ip) return null;
  const port = process.env.CLIENT_PORT ?? (new URL(SITE).port || '8787');
  return `http://${ip}:${port}`;
}

const media = new MediaUploader(SITE, TOKEN, path.join(DATA, 'cache'), log);

let ws: WebSocket | null = null;
let lastHeard = 0;
let delay = 500;

function send(msg: AgentMessage) {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

async function run(job: ScrapeJob) {
  log(`посты для @${job.nick} для комнаты ${job.code}`);
  try {
    send({ e: 'started', d: { jobId: job.id } });
    const res = await source.getReposts(job.nick, {
      onProfile: (profile) => send({ e: 'profile', d: { jobId: job.id, profile } }),
    });
    const posts = res.status === 'ok' ? await media.upload(res.posts) : [];
    const status = res.status === 'ok' && posts.length === 0 ? 'empty' : res.status;
    send({ e: 'result', d: { jobId: job.id, status, posts, ...(res.error ? { error: res.error } : {}), ...(res.sources ? { sources: res.sources } : {}), ...(res.profile ? { profile: res.profile } : {}) } });
    log(`@${job.nick}: ${status}, постов ${posts.length}`);
  } catch (e) {
    send({ e: 'result', d: { jobId: job.id, status: 'error', posts: [], error: String(e) } });
  }
}

const running = new Set<string>();

function connect() {
  const target = new URL('/agent', SITE);
  target.protocol = target.protocol === 'https:' ? 'wss:' : 'ws:';
  if (TOKEN) target.searchParams.set('token', TOKEN);
  const sock = new WebSocket(target);
  ws = sock;
  sock.onopen = () => {
    delay = 500;
    lastHeard = Date.now();
    send({ e: 'hello', d: { mock: true, lanUrl: lanUrl() } });
    log(`на связи с ${SITE} (демо-режим)`);
  };
  sock.onmessage = (ev) => {
    lastHeard = Date.now();
    if (typeof ev.data !== 'string' || ev.data === 'pong') return;
    let msg: { e: string; d: unknown };
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }
    if (msg.e === 'scrape') {
      const job = msg.d as ScrapeJob;
      // После переподключения сайт присылает очередь заново: не берём дважды.
      if (running.has(job.id)) return;
      running.add(job.id);
      void run(job).finally(() => running.delete(job.id));
    }
  };
  sock.onclose = (ev) => {
    if (ws !== sock) return;
    ws = null;
    if (ev.code === 4000) {
      log('к сайту подключился другой агент, этот отключаю');
      process.exit(0);
    }
    if (ev.code === 1008 || ev.reason) log(`сайт закрыл соединение: ${ev.code} ${ev.reason}`);
    setTimeout(connect, delay);
    delay = Math.min(10_000, delay * 2);
  };
  sock.onerror = () => {
    // Подробности придут в onclose; при 401 подскажем про токен.
    void fetch(new URL('/agent', SITE), { headers: { authorization: `Bearer ${TOKEN}` } })
      .then(async (r) => {
        if (r.status === 401) log(`сайт не пускает: ${await r.text()}`);
      })
      .catch(() => log(`нет связи с ${SITE}, пробую снова…`));
  };
}

setInterval(() => {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  if (Date.now() - lastHeard > SILENCE_LIMIT_MS) {
    log('сайт молчит, переподключаюсь');
    ws.close();
    return;
  }
  ws.send('ping');
}, HEARTBEAT_MS);

console.log(`\n  Repostless — демо-режим`);
console.log(`  Сайт: ${SITE}`);
const lan = lanUrl();
if (lan) {
  console.log(`  Ведущий: ${lan}/host\n  Гости заходят по QR на доске или здесь:`);
  qrcode.generate(`${lan}/join`, { small: true });
} else {
  console.log(`  Ведущий: ${SITE}/host\n  Окно оставьте открытым: пока оно работает, игроки получают посты из демо-набора.\n`);
}
connect();
