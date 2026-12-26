import { DurableObject } from 'cloudflare:workers';
import { MEDIA_BYTES, oldestToFree } from '../limits.js';
import type { Env } from './env.js';

/** Строка SQLite в Durable Object — до 2 МБ, поэтому файл режем на куски. */
const CHUNK = 1024 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Браузер ведущего помнит найденное 14 дней, картинки живут на день дольше. */
const KEEP_MS = 15 * DAY_MS;
/** Самый большой файл, который берём. */
export const MAX_MEDIA_BYTES = 25 * 1024 * 1024;

/**
 * Картинки и музыка фото-постов. Ссылки TikTok быстро протухают,
 * поэтому браузер ведущего заливает файлы сюда: `media/<код комнаты>/<id поста>/1`.
 */
export class MediaObject extends DurableObject<Env> {
  private readonly sql: SqlStorage;
  /** Занято байт. Считаем один раз на пробуждение: каждая сумма читает всю таблицу. */
  private used: number | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS files (path TEXT PRIMARY KEY, type TEXT NOT NULL, size INTEGER NOT NULL, chunks INTEGER NOT NULL, created INTEGER NOT NULL)',
    );
    this.sql.exec('CREATE TABLE IF NOT EXISTS chunks (path TEXT NOT NULL, n INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (path, n))');
  }

  override async fetch(request: Request): Promise<Response> {
    const path = decodeURIComponent(new URL(request.url).pathname.replace(/^\/+/, ''));
    if (request.method === 'PUT') return this.put(path, request);
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405 });
    const file = this.sql
      .exec<{ type: string; size: number; chunks: number }>('SELECT type, size, chunks FROM files WHERE path = ?', path)
      .toArray()[0];
    if (!file) return new Response('Not found', { status: 404 });
    const headers = {
      'content-type': file.type,
      'content-length': String(file.size),
      'cache-control': 'public, max-age=21600',
      'x-content-type-options': 'nosniff',
    };
    if (request.method === 'HEAD') return new Response(null, { headers });
    const body = new Uint8Array(file.size);
    let at = 0;
    for (const row of this.sql
      .exec<{ data: ArrayBuffer }>('SELECT data FROM chunks WHERE path = ? ORDER BY n', path)
      .toArray()) {
      const part = new Uint8Array(row.data);
      body.set(part, at);
      at += part.byteLength;
    }
    return new Response(body, { headers });
  }

  private async put(path: string, request: Request): Promise<Response> {
    const data = new Uint8Array(await request.arrayBuffer());
    if (data.byteLength > MAX_MEDIA_BYTES) return new Response('Файл слишком большой', { status: 413 });
    const type = request.headers.get('content-type') ?? 'application/octet-stream';
    this.remove(path);
    this.makeRoom(data.byteLength);
    const chunks = Math.max(1, Math.ceil(data.byteLength / CHUNK));
    for (let n = 0; n < chunks; n++) {
      this.sql.exec('INSERT INTO chunks (path, n, data) VALUES (?, ?, ?)', path, n, data.slice(n * CHUNK, (n + 1) * CHUNK));
    }
    this.sql.exec(
      'INSERT INTO files (path, type, size, chunks, created) VALUES (?, ?, ?, ?, ?) ON CONFLICT (path) DO UPDATE SET type = excluded.type, size = excluded.size, chunks = excluded.chunks, created = excluded.created',
      path,
      type,
      data.byteLength,
      chunks,
      Date.now(),
    );
    this.used = this.total() + data.byteLength;
    const alarm = await this.ctx.storage.getAlarm();
    if (alarm === null || alarm > Date.now() + DAY_MS) await this.ctx.storage.setAlarm(Date.now() + DAY_MS);
    return new Response(String(data.byteLength), { status: 201 });
  }

  private total(): number {
    this.used ??= this.sql.exec<{ n: number }>('SELECT COALESCE(SUM(size), 0) AS n FROM files').one().n;
    return this.used;
  }

  private remove(path: string): void {
    const file = this.sql.exec<{ size: number }>('SELECT size FROM files WHERE path = ?', path).toArray()[0];
    if (!file) return;
    const left = this.total() - file.size;
    this.sql.exec('DELETE FROM chunks WHERE path = ?', path);
    this.sql.exec('DELETE FROM files WHERE path = ?', path);
    this.used = left;
  }

  /** Место кончается — стираем самое старое, иначе новые фото-посты перестанут попадать в игру. */
  private makeRoom(bytes: number): void {
    const need = this.total() + bytes - MEDIA_BYTES;
    if (need <= 0) return;
    const files = this.sql.exec<{ path: string; size: number }>('SELECT path, size FROM files ORDER BY created').toArray();
    // С запасом, чтобы не перебирать таблицу на каждом файле.
    for (const f of oldestToFree(files, need + MEDIA_BYTES / 20)) this.remove(f.path);
  }

  /** Раз в сутки стираем старое. */
  override async alarm(): Promise<void> {
    const old = Date.now() - KEEP_MS;
    const paths = this.sql.exec<{ path: string }>('SELECT path FROM files WHERE created < ?', old).toArray();
    for (const { path } of paths) this.remove(path);
    if (this.total() > 0) await this.ctx.storage.setAlarm(Date.now() + DAY_MS);
  }
}
