// Ноутбук ведущего: агент скрапера. Игра живёт на сайте (Cloudflare), а репосты
// ищет Python-скрапер здесь, с домашнего IP и с входом в TikTok. Агент держит
// WebSocket с сайтом, берёт задания «найди посты @ника», ищет их через ту же
// очередь и кэш, что и раньше, заливает на сайт картинки фото-постов и отдаёт итог.
//
//   npm run agent          адрес сайта и секрет из .env (REPOSTLESS_URL, AGENT_TOKEN)
//   npm run agent:demo     демо-набор вместо TikTok, можно добавить ботов

import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import qrcode from 'qrcode-terminal';
import type { AgentMessage, Post, ScrapeJob } from '@rg/shared';
import { MockSource } from './mockSource.js';
import { PythonSource, ScrapeService } from './scraper.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
// Адрес сайта и секрет можно один раз записать в .env в корне проекта (он не уходит в git).
try {
  process.loadEnvFile(path.join(ROOT, '.env'));
} catch {
  /* файла нет — берём из окружения */
}
const MOCK = process.env.SCRAPER === 'mock';
const SITE = (process.env.REPOSTLESS_URL ?? 'http://localhost:8787').replace(/\/+$/, '');
const TOKEN = process.env.AGENT_TOKEN ?? '';
const LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(SITE);

const HEARTBEAT_MS = 20_000;
const SILENCE_LIMIT_MS = 45_000;

const log = (...a: unknown[]) => console.log('[agent]', ...a);

// Заглушка раздаёт демо-посты по порядку входа: старый кэш после перезапуска дал бы пересечения.
if (MOCK) rmSync(path.join(DATA, 'cache-mock'), { recursive: true, force: true });

const scraper = new ScrapeService(
  MOCK ? new MockSource(1500, path.join(DATA, 'cache', 'demo.json')) : new PythonSource(path.join(ROOT, 'scraper')),
  path.join(DATA, MOCK ? 'cache-mock' : 'cache'),
  !MOCK,
);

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

const CONTENT_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.heic': 'image/heic',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
};

const uploaded = new Set<string>();

/** Залить файл фото-поста на сайт, если его там ещё нет. */
async function upload(rel: string): Promise<void> {
  if (!rel.startsWith('media/') || uploaded.has(rel)) return;
  const url = `${SITE}/cache/${rel.split('/').map(encodeURIComponent).join('/')}`;
  const auth = { authorization: `Bearer ${TOKEN}` };
  const head = await fetch(url, { method: 'HEAD' });
  if (head.ok) {
    uploaded.add(rel);
    return;
  }
  const file = path.join(DATA, 'cache', rel);
  const size = (await stat(file)).size;
  const body = await readFile(file);
  const type = CONTENT_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
  const res = await fetch(url, { method: 'PUT', headers: { ...auth, 'content-type': type }, body });
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  uploaded.add(rel);
  log(`залил ${rel} (${Math.round(size / 1024)} КБ)`);
}

/** Картинки и музыка фото-постов, которые должны быть на сайте. */
async function uploadMedia(posts: Post[]): Promise<Post[]> {
  const ok: Post[] = [];
  for (const post of posts) {
    const files = [...post.images, ...(post.audio ? [post.audio] : [])];
    try {
      for (const f of files) await upload(f);
      ok.push(post);
    } catch (e) {
      // Без картинок фото-пост не показать: лучше без него, чем с пустым экраном.
      if (post.type === 'photo') log(`пост ${post.id} без картинок на сайте, пропускаю:`, (e as Error).message);
      else ok.push(post);
    }
  }
  return ok;
}

let ws: WebSocket | null = null;
let lastHeard = 0;
let delay = 500;

function send(msg: AgentMessage) {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

async function run(job: ScrapeJob) {
  log(`ищу @${job.nick} для комнаты ${job.code}${job.headful ? ' (с окном браузера)' : ''}`);
  try {
    const res = await scraper.get(job.nick, {
      fresh: job.fresh,
      headful: job.headful,
      onStart: () => send({ e: 'started', d: { jobId: job.id } }),
      onProfile: (profile) => send({ e: 'profile', d: { jobId: job.id, profile } }),
    });
    const posts = res.status === 'ok' ? await uploadMedia(res.posts) : [];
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
    send({ e: 'hello', d: { mock: MOCK, lanUrl: lanUrl() } });
    log(`на связи с ${SITE}${MOCK ? ' (демо-режим)' : ''}`);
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
      log('к сайту подключился другой ноутбук, этот отключаю');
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

console.log(`\n  Repostless — ноутбук ведущего${MOCK ? ' (демо-режим)' : ''}`);
console.log(`  Сайт: ${SITE}`);
const lan = lanUrl();
if (lan) {
  console.log(`  Ведущий: ${lan}/host\n  Гости заходят по QR на доске или здесь:`);
  qrcode.generate(`${lan}/join`, { small: true });
} else {
  console.log(`  Ведущий: ${SITE}/host\n  Окно оставьте открытым: пока оно работает, игра находит репосты.\n`);
}
/** Без Apify (или входа в TikTok) скрапер не увидит чужие репосты: предупредить сразу, а не после первого игрока. */
function warnIfLoggedOut() {
  if (MOCK) return;
  if (process.env.APIFY_TOKEN) {
    log(`репосты собирает Apify (${process.env.APIFY_REPOSTS_ACTOR ?? 'maximedupre/tiktok-reposts'})`);
    return;
  }
  log('⚠ нет APIFY_TOKEN в .env: репосты TikTok нашему браузеру не отдаёт, будут только лайки. Бесплатный токен: apify.com → Settings → API & Integrations.');
  const res = spawnSync('uv', ['run', 'scrape.py', '--check-login'], { cwd: path.join(ROOT, 'scraper'), encoding: 'utf8', timeout: 60_000 });
  if (res.error) {
    log(`скрапер не запускается: ${res.error.message}. Нужен uv (https://docs.astral.sh/uv/) и \`uv run playwright install chromium\` в scraper/`);
    return;
  }
  let loggedIn: boolean | null = null;
  try {
    loggedIn = (JSON.parse(res.stdout.trim().split('\n').pop() ?? '') as { loggedIn?: boolean }).loggedIn ?? null;
  } catch {
    log(`не смог проверить вход в TikTok: ${(res.stderr || res.stdout).trim().slice(-300)}`);
    return;
  }
  if (!loggedIn) log('в браузере скрапера нет входа в TikTok (`npm run login`): без него и без Apify репостов не будет.');
}

warnIfLoggedOut();
connect();
