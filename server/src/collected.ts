// Посты, которые прислал браузер ведущего: проверяем форму, прежде чем показывать их гостям.

import type { Post, PostKind, ScrapeProfile, ScrapeStatus } from '@repostless/shared';
import type { ScrapeOutcome } from './room/RoomCore.js';

/** По 40 с каждой вкладки: столько присылает расширение. */
const MAX_POSTS = 80;
const MAX_IMAGES = 40;
const STATUSES: ScrapeOutcome['status'][] = ['ok', 'private', 'not_found', 'empty', 'captcha', 'login', 'error'];
/** Файлы, которые этот или другой ведущий залил через /api/rooms/<код>/media/…. */
export const MEDIA_PATH = /^media\/[A-HJ-NP-Z]{4}\/\d{5,25}\/(\d{1,2}|audio)$/;

type Raw = Record<string, unknown>;
const record = (v: unknown): Raw => (v && typeof v === 'object' ? (v as Raw) : {});
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');
const link = (v: unknown): string => (typeof v === 'string' && v.length <= 2000 && v.startsWith('https://') ? v : '');
const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.trunc(v) : 0);
const status = (v: unknown): ScrapeOutcome['status'] =>
  STATUSES.includes(v as ScrapeOutcome['status']) ? (v as ScrapeOutcome['status']) : 'error';

function cleanPost(value: unknown): Post | null {
  const p = record(value);
  const id = text(p['id'], 26);
  if (!/^\d{5,25}$/.test(id)) return null;
  const media = (v: unknown): v is string => typeof v === 'string' && MEDIA_PATH.test(v);
  const images = Array.isArray(p['images']) ? p['images'].slice(0, MAX_IMAGES).filter(media) : [];
  const type = p['type'] === 'photo' ? 'photo' : 'video';
  if (type === 'photo' && !images.length) return null;
  const stats = record(p['stats']);
  const kind: PostKind = p['kind'] === 'like' ? 'like' : 'repost';
  return {
    id,
    type,
    kind,
    images: type === 'photo' ? images : [],
    audio: type === 'photo' && media(p['audio']) ? p['audio'] : null,
    authorUniqueId: text(p['authorUniqueId'], 64),
    authorNickname: text(p['authorNickname'], 100),
    authorAvatar: link(p['authorAvatar']),
    desc: text(p['desc'], 1000),
    musicTitle: text(p['musicTitle'], 200),
    cover: link(p['cover']),
    createTime: count(p['createTime']),
    stats: { likes: count(stats['likes']), comments: count(stats['comments']), saves: count(stats['saves']), shares: count(stats['shares']) },
  };
}

export function cleanProfile(value: unknown): ScrapeProfile | null {
  const p = record(value);
  return typeof p['nickname'] === 'string' ? { nickname: text(p['nickname'], 100), avatar: link(p['avatar']) } : null;
}

export function cleanOutcome(value: unknown): ScrapeOutcome {
  const o = record(value);
  const seen = new Set<string>();
  const posts: Post[] = [];
  for (const raw of Array.isArray(o['posts']) ? o['posts'].slice(0, MAX_POSTS) : []) {
    const post = cleanPost(raw);
    if (!post || seen.has(post.id)) continue;
    seen.add(post.id);
    posts.push(post);
  }
  const given = status(o['status']);
  const out: ScrapeOutcome = { status: given === 'ok' && !posts.length ? 'empty' : given, posts };
  const sources = record(o['sources']);
  const known: { reposts?: ScrapeStatus; likes?: ScrapeStatus } = {};
  for (const key of ['reposts', 'likes'] as const) if (sources[key] !== undefined) known[key] = status(sources[key]);
  if (Object.keys(known).length) out.sources = known;
  const profile = cleanProfile(o['profile']);
  if (profile) out.profile = profile;
  if (typeof o['error'] === 'string') out.error = text(o['error'], 200);
  return out;
}
