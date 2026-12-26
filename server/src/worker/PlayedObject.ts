import { DurableObject } from 'cloudflare:workers';
import type { PlayedPosts } from '../room/RoomCore.js';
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
