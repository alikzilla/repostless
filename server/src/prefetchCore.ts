import type { ScrapeResult, ScrapeService } from './scraper.js';

export interface PrefetchLine {
  nick: string;
  /** cached — уже собран; skipped — не искали, потому что кончились деньги Apify. */
  outcome: 'cached' | 'found' | 'failed' | 'skipped';
  reposts: number;
  detail?: string;
}

const repostsIn = (r: ScrapeResult) => r.posts.filter((p) => p.kind !== 'like').length;

/** Собрать репосты списка ников в кэш агента. Порядок итогов — как у ников. */
export async function prefetch(
  service: ScrapeService,
  nicks: string[],
  concurrency = 3,
  onLine: (line: PrefetchLine) => void = () => {},
): Promise<PrefetchLine[]> {
  const out: PrefetchLine[] = new Array(nicks.length);
  let next = 0;
  let broke = false;

  async function one(nick: string): Promise<PrefetchLine> {
    const hit = await service.cached(nick);
    if (hit) return { nick, outcome: 'cached', reposts: repostsIn(hit), detail: hit.status };
    if (broke) return { nick, outcome: 'skipped', reposts: 0 };
    const res = await service.get(nick);
    if (res.error?.includes('apify_no_credit')) broke = true;
    const reposts = repostsIn(res);
    if (reposts) return { nick, outcome: 'found', reposts };
    const detail = res.sources?.reposts ?? res.status;
    return { nick, outcome: 'failed', reposts, detail: res.error ? `${detail}: ${res.error}` : detail };
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, nicks.length) }, async () => {
      while (next < nicks.length) {
        const i = next++;
        const line = await one(nicks[i]!);
        out[i] = line;
        onLine(line);
      }
    }),
  );
  return out;
}
