// Сбор репостов расширением Chrome: страница ведущего просит открыть профиль игрока,
// получает посты, заливает картинки фото-постов на сайт и отдаёт итог комнате.

import { useCallback, useEffect, useRef, useState } from 'react';
import type { CollectedOutcome, CollectLimits, HostAction, HostView, Post, PublicPlayer } from '@repostless/shared';
import { DEFAULT_SETTINGS } from '@repostless/shared';
import { store } from '../net/socket';
import { forgetOld, recall, remember } from './found';

export const EXTENSION_URL = 'https://github.com/alikzilla/repostless-extension';
/** Расширение подаёт голос каждые пару секунд; в фоне Chrome притормаживает его до раза в минуту. */
const SILENCE_MS = 90_000;
/** С этой версии расширение умеет останавливаться на заданном числе и говорит, сколько собрало. */
const LIMITS_PROTOCOL = 2;
/** Чаще раза в секунду комнату ходом сбора не дёргаем. */
const PROGRESS_MS = 1000;

interface Media {
  images: string[];
  audio: string | null;
}
type FromExtension =
  | { e: 'ready'; protocol?: number }
  | { e: 'gone' }
  | { e: 'opened'; nick: string; tabId: number }
  | { e: 'progress'; nick: string; text: string; reposts?: number; likes?: number }
  | { e: 'post'; nick: string; post: Post; media: Media }
  | { e: 'done'; nick: string; result: Omit<CollectedOutcome, 'posts'> };

export interface Session {
  code: string;
  hostToken: string;
}

const ask = (message: { e: 'ping' } | { e: 'open'; nick: string; limits: CollectLimits } | { e: 'close'; tabId: number }) =>
  window.postMessage({ to: 'repost-collector', ...message }, window.location.origin);

function listen(fn: (m: FromExtension) => void): () => void {
  const on = (ev: MessageEvent) => {
    if (ev.source === window && ev.data?.from === 'repost-collector') fn(ev.data as FromExtension);
  };
  window.addEventListener('message', on);
  return () => window.removeEventListener('message', on);
}

async function upload(session: Session, postId: string, name: string, dataUrl: string): Promise<string> {
  const blob = await (await fetch(dataUrl)).blob();
  const res = await fetch(`/api/rooms/${session.code}/media/${postId}/${name}`, {
    method: 'PUT',
    headers: { 'content-type': blob.type, 'x-host-token': session.hostToken },
    body: blob,
  });
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  return `media/${session.code}/${postId}/${name}`;
}

/** Пост с файлами на сайте; null — фото-пост без картинок не показать. */
async function withMedia(session: Session, post: Post, media: Media): Promise<Post | null> {
  if (post.type !== 'photo') return post;
  try {
    const images = await Promise.all(media.images.map((data, i) => upload(session, post.id, String(i + 1), data)));
    const audio = media.audio ? await upload(session, post.id, 'audio', media.audio).catch(() => null) : null;
    return { ...post, images, audio };
  } catch (e) {
    console.warn(`[collector] фото-пост ${post.id} пропущен:`, e);
    return null;
  }
}

/** Картинки могли вытеснить с сайта раньше срока: такие фото-посты из памяти не берём. */
async function withLiveMedia(outcome: CollectedOutcome): Promise<CollectedOutcome> {
  const alive = await Promise.all(
    outcome.posts.map(async (p) => {
      if (p.type !== 'photo' || !p.images[0]) return true;
      return fetch(`/cache/${p.images[0]}`, { method: 'HEAD', cache: 'no-store' }).then((r) => r.status !== 404, () => true);
    }),
  );
  return { ...outcome, posts: outcome.posts.filter((_, i) => alive[i]) };
}

/** Один ник: от открытия вкладки до готового итога. */
function collectNick(
  session: Session,
  nick: string,
  limits: CollectLimits,
  signal: AbortSignal,
  onProgress: (found: CollectLimits, text: string) => void,
): Promise<CollectedOutcome> {
  return new Promise((resolve) => {
    let tabId: number | null = null;
    let timer = 0;
    const posts: Promise<Post | null>[] = [];
    /** Сколько постов уже пришло. Старое расширение само чисел не называет и присылает лишнее. */
    const got: CollectLimits = { reposts: 0, likes: 0 };
    const finish = async (result: Omit<CollectedOutcome, 'posts'>) => {
      stop();
      window.clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      resolve({ ...result, posts: (await Promise.all(posts)).filter((p) => p !== null) });
    };
    const fail = (error: string) => {
      if (tabId !== null) ask({ e: 'close', tabId });
      void finish({ status: 'error', error });
    };
    const cancel = () => fail('cancelled');
    const alive = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => fail('timeout'), SILENCE_MS);
    };
    const stop = listen((m) => {
      if (m.e === 'gone') return fail('extension_reloaded');
      if (m.e === 'ready' || m.nick !== nick) return;
      alive();
      if (m.e === 'opened') tabId = m.tabId;
      else if (m.e === 'progress') onProgress({ reposts: m.reposts ?? got.reposts, likes: m.likes ?? got.likes }, m.text);
      else if (m.e === 'post') {
        const kind = m.post.kind === 'like' ? 'likes' : 'reposts';
        if (got[kind] >= limits[kind]) return;
        got[kind] += 1;
        posts.push(withMedia(session, m.post, m.media));
      }
      else void finish(m.result);
    });
    signal.addEventListener('abort', cancel);
    alive();
    ask({ e: 'open', nick, limits });
  });
}

export interface Collector {
  /** Расширение стоит в этом браузере. */
  ready: boolean;
  /** Расширение старое: собирает по 40 и не говорит, сколько нашло. */
  outdated: boolean;
  /** Подождали ответа и не дождались: расширения нет. */
  missing: boolean;
  /** Кого собираем сейчас. */
  active: { playerId: string; text: string } | null;
  /** Кому ещё нужны посты. */
  waiting: PublicPlayer[];
  collect(players: PublicPlayer[]): void;
  cancel(): void;
}

export function useCollector(view: HostView | null, session: Session | null, send: (action: HostAction) => Promise<unknown>): Collector {
  const [ready, setReady] = useState(false);
  const [outdated, setOutdated] = useState(false);
  const [waited, setWaited] = useState(false);
  const [active, setActive] = useState<Collector['active']>(null);
  const abort = useRef<AbortController | null>(null);
  /** Для кого уже заглянули в память: второй раз не ищем и не шлём. */
  const given = useRef(new Set<string>());
  /** Настройку могут менять и во время сбора: следующий игрок пойдёт уже с новой. */
  const limits = useRef<CollectLimits>(DEFAULT_SETTINGS.collect);
  if (view) limits.current = view.settings.collect;

  useEffect(() => {
    const stop = listen((m) => {
      if (m.e === 'ready') {
        setReady(true);
        setOutdated((m.protocol ?? 1) < LIMITS_PROTOCOL);
      } else if (m.e === 'gone') setReady(false);
    });
    ask({ e: 'ping' });
    // Расширение могли поставить, пока страница открыта: после обновления страницы оно отзовётся сразу.
    const again = window.setTimeout(() => ask({ e: 'ping' }), 1000);
    const enough = window.setTimeout(() => setWaited(true), 2000);
    forgetOld(store);
    return () => {
      stop();
      window.clearTimeout(again);
      window.clearTimeout(enough);
    };
  }, []);

  useEffect(() => () => abort.current?.abort(), []);

  const real = !!view && view.phase === 'lobby';
  const waiting = real
    ? view.players.filter((p) => (p.scrape.status === 'queued' || p.scrape.status === 'running') && p.id !== active?.playerId)
    : [];

  // Ник, который собирали недавно, отдаём сразу: вкладку TikTok не открываем.
  useEffect(() => {
    for (const p of waiting) {
      const key = `${p.id}:${p.nick}`;
      if (given.current.has(key)) continue;
      given.current.add(key);
      const outcome = recall(store, p.nick, limits.current);
      if (!outcome) continue;
      withLiveMedia(outcome)
        .then((live) => (live.posts.length ? send({ type: 'collected', playerId: p.id, nick: p.nick, outcome: live }) : null))
        .catch(() => given.current.delete(key));
    }
  });

  const collect = useCallback(
    async (players: PublicPlayer[]) => {
      if (!session || abort.current) return;
      const control = new AbortController();
      abort.current = control;
      try {
        for (const p of players) {
          if (control.signal.aborted) break;
          const want = limits.current;
          setActive({ playerId: p.id, text: 'Открываю TikTok…' });
          await send({ type: 'collecting', playerId: p.id, nick: p.nick }).catch(() => {});
          let sentAt = 0;
          let last = '';
          const got = await collectNick(session, p.nick, want, control.signal, (found, text) => {
            setActive({ playerId: p.id, text });
            const key = `${found.reposts}:${found.likes}`;
            const full = found.reposts >= want.reposts && found.likes >= want.likes;
            if (key === last || (!full && Date.now() - sentAt < PROGRESS_MS)) return;
            last = key;
            sentAt = Date.now();
            void send({ type: 'progress', playerId: p.id, nick: p.nick, ...found }).catch(() => {});
          });
          remember(store, p.nick, got, want);
          // Сорвавшееся «Обновить» не отнимает то, что уже было собрано.
          const outcome = got.status === 'error' ? (recall(store, p.nick) ?? got) : got;
          await send({ type: 'collected', playerId: p.id, nick: p.nick, outcome }).catch((e) => console.warn('[collector]', e));
        }
      } finally {
        abort.current = null;
        setActive(null);
      }
    },
    [session, send],
  );

  return { ready, outdated: ready && outdated, missing: waited && !ready, active, waiting, collect: (players) => void collect(players), cancel: () => abort.current?.abort() };
}
