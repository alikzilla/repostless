import { DurableObject } from 'cloudflare:workers';
import type { PlayedPosts } from '../room/RoomCore.js';
import { dayOf, ROOMS_PER_DAY, ROOMS_PER_DAY_TOTAL } from '../limits.js';
import type { Env } from './env.js';

/** Столько сыгранный пост точно не повторяется в других комнатах: хватает на вечер. */
const PLAYED_RECENT_MS = 24 * 60 * 60 * 1000;
/** Столько помним сыгранное вообще: дольше суток пост просто идёт последним в очереди. */
const PLAYED_KEEP_MS = 90 * 24 * 60 * 60 * 1000;

/** Общая память сайта: id сыгранных постов, чтобы они не повторялись и в новой комнате. */
export class PlayedObject extends DurableObject<Env> {
  private readonly sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS played (id TEXT PRIMARY KEY, at INTEGER NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS quota (day TEXT NOT NULL, who TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, who))');
  }

  /** Можно ли создать ещё одну комнату сегодня. Адрес храним только отпечатком и только до завтра. */
  async allowRoom(address: string): Promise<boolean> {
    const day = dayOf(Date.now());
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${day}:${address}`));
    const who = Array.from(new Uint8Array(digest).slice(0, 12), (b) => b.toString(16).padStart(2, '0')).join('');
    const count = (key: string) => this.sql.exec<{ n: number }>('SELECT n FROM quota WHERE day = ? AND who = ?', day, key).toArray()[0]?.n ?? 0;
    if (count(who) >= ROOMS_PER_DAY || count('all') >= ROOMS_PER_DAY_TOTAL) return false;
    for (const key of [who, 'all'])
      this.sql.exec('INSERT INTO quota (day, who, n) VALUES (?, ?, 1) ON CONFLICT (day, who) DO UPDATE SET n = n + 1', day, key);
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.parse(day) + 24 * 60 * 60 * 1000);
    return true;
  }

  /** Полночь: вчерашние счётчики больше не нужны. */
  override async alarm(): Promise<void> {
    this.sql.exec('DELETE FROM quota WHERE day < ?', dayOf(Date.now()));
  }

  /** Комната показала эти посты. */
  async record(postIds: string[]): Promise<void> {
    const now = Date.now();
    for (const id of postIds)
      this.sql.exec('INSERT INTO played (id, at) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET at = excluded.at', id, now);
    this.sql.exec('DELETE FROM played WHERE at < ?', now - PLAYED_KEEP_MS);
  }

  /** Какие из этих постов уже играли в других комнатах. */
  async among(postIds: string[]): Promise<PlayedPosts> {
    const recentFrom = Date.now() - PLAYED_RECENT_MS;
    const out: PlayedPosts = { recent: [], before: [] };
    for (const id of postIds) {
      const row = this.sql.exec<{ at: number }>('SELECT at FROM played WHERE id = ?', id).toArray()[0];
      if (row) (row.at >= recentFrom ? out.recent : out.before).push(id);
    }
    return out;
  }
}
