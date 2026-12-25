// Собрать репосты заранее, до игры, в тот же кэш, из которого берёт агент.
//
//   npm run prefetch -- nick1 nick2          показать план и цену
//   npm run prefetch -- nick1 nick2 --yes    собрать
//   npm run prefetch -- --yes                ники из data/friends.txt

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeNick } from '@rg/shared';
import { prefetch, type PrefetchLine } from './prefetchCore.js';
import { PythonSource, ScrapeService } from './scraper.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = path.join(ROOT, 'data');
const LIST = path.join(DATA, 'friends.txt');
/** 30 репостов у актора по умолчанию вместе со стартом, см. scraper/repost/apify.py. */
const USD_PER_NICK = 0.1;

try {
  process.loadEnvFile(path.join(ROOT, '.env'));
} catch {
  /* файла нет — берём из окружения */
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const args = process.argv.slice(2);
const yes = args.includes('--yes');
const unknown = args.filter((a) => a.startsWith('--') && a !== '--yes');
if (unknown.length) fail(`не знаю ${unknown.join(', ')}; есть только --yes`);

let raw = args.filter((a) => !a.startsWith('--'));
if (!raw.length) {
  try {
    raw = readFileSync(LIST, 'utf8').split('\n').filter((l) => l.trim() && !l.trim().startsWith('#'));
  } catch {
    fail(`нужны ники: npm run prefetch -- nick1 nick2, или список в ${LIST}`);
  }
}
const nicks = [...new Set(raw.map(normalizeNick).filter(Boolean))];
if (!nicks.length) fail('список ников пуст');

const service = new ScrapeService(new PythonSource(path.join(ROOT, 'scraper')), path.join(DATA, 'cache'));

const todo: string[] = [];
for (const nick of nicks) if (!(await service.cached(nick))) todo.push(nick);
console.log(
  `Ников: ${nicks.length}, уже собрано: ${nicks.length - todo.length}, искать: ${todo.length} (около $${(todo.length * USD_PER_NICK).toFixed(2)} в Apify)`,
);
if (!yes) {
  if (todo.length) console.log(`Искать: ${todo.join(', ')}\nЗапустить: та же команда с --yes`);
  process.exit(0);
}
if (todo.length && !process.env.APIFY_TOKEN) fail('нет APIFY_TOKEN в .env: без него репосты не собрать');

const TEXT: Record<PrefetchLine['outcome'], string> = {
  cached: 'уже собран',
  found: 'собран',
  failed: 'не вышло',
  skipped: 'пропущен: кончились деньги Apify',
};
const lines = await prefetch(service, nicks, 3, (l) =>
  console.log(`@${l.nick}: ${TEXT[l.outcome]}, репостов ${l.reposts}${l.detail ? ` (${l.detail})` : ''}`),
);
console.log(`Готовы к игре: ${lines.filter((l) => l.reposts > 0).length} из ${lines.length}`);
