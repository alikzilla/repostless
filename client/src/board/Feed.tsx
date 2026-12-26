// Лента на доске: вертикальный пост по центру, колонка справа, подпись снизу, свайп между раундами.

import { useEffect, useRef, useState } from 'react';
import { KIND_VERB, type Post } from '@repostless/shared';
import { trackVideoEnd } from './videoEnd';
import {
  Avatar,
  BookmarkIcon,
  CommentIcon,
  HeartIcon,
  KindIcon,
  MusicNote,
  PlusBadge,
  ShareIcon,
  compact,
} from '../ui/kit';

export const mediaUrl = (p: string) => (/^https?:/.test(p) ? p : `/cache/${p}`);

/** Параметры официального embed-плеера: прячем весь его интерфейс, рисуем свой. */
function playerSrc(id: string): string {
  const q = new URLSearchParams({
    controls: '0',
    progress_bar: '0',
    play_button: '0',
    volume_control: '0',
    fullscreen_button: '0',
    timestamp: '0',
    loop: '1',
    autoplay: '1',
    music_info: '0',
    description: '0',
    rel: '0',
    native_context_menu: '0',
    closed_caption: '0',
  });
  return `https://www.tiktok.com/player/v1/${id}?${q}`;
}

type PlayerMsg = { 'x-tiktok-player'?: boolean; type?: string; value?: unknown };

function send(frame: HTMLIFrameElement | null, type: string, value?: unknown) {
  frame?.contentWindow?.postMessage({ type, value, 'x-tiktok-player': true }, '*');
}

function VideoMedia({
  id,
  active,
  soundOn,
  onPlaying,
  onError,
  onProgress,
  onVideoLeft,
}: {
  id: string;
  active: boolean;
  soundOn: boolean;
  onPlaying: () => void;
  onError: (msg: string) => void;
  onProgress: (p: number) => void;
  onVideoLeft: (leftMs: number) => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  const cb = useRef({ onPlaying, onError, onProgress, onVideoLeft });
  cb.current = { onPlaying, onError, onProgress, onVideoLeft };
  const [trackEnd] = useState(() => trackVideoEnd((leftMs) => cb.current.onVideoLeft(leftMs)));

  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      let data = e.data as PlayerMsg | string;
      if (typeof data === 'string') {
        try {
          data = JSON.parse(data) as PlayerMsg;
        } catch {
          return;
        }
      }
      if (!data || !data['x-tiktok-player']) return;
      switch (data.type) {
        case 'onPlayerReady':
          setReady(true);
          break;
        case 'onStateChange':
          if (data.value === 1) cb.current.onPlaying();
          break;
        case 'onCurrentTime': {
          const v = data.value as { currentTime?: number; duration?: number };
          if (v?.duration) {
            cb.current.onProgress((v.currentTime ?? 0) / v.duration);
            trackEnd(v.currentTime ?? 0, v.duration, performance.now());
          }
          break;
        }
        case 'onPlayerError': {
          const v = data.value as { errorType?: string; errorCode?: number };
          // Автоплей заблокирован — это не поломка видео, звук включится после клика.
          if (v?.errorCode === 3002) send(frame.current, 'mute');
          else cb.current.onError(v?.errorType ?? 'ошибка плеера');
          break;
        }
      }
    };
    window.addEventListener('message', on);
    return () => window.removeEventListener('message', on);
  }, [trackEnd]);

  useEffect(() => {
    if (!ready) return;
    if (active) {
      send(frame.current, soundOn ? 'unMute' : 'mute');
      send(frame.current, 'play');
    } else send(frame.current, 'pause');
  }, [ready, active, soundOn]);

  return (
    <iframe
      ref={frame}
      src={playerSrc(id)}
      title="Видео"
      allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
      // Плеер всё равно рисует свою шапку с автором и колонку лайков (параметры их не прячут).
      // Делаем iframe шире и выше кадра: колонка уезжает в боковую полосу, шапка — выше кадра,
      // плашки снизу (например «AI-generated») — ниже,
      // а наружу видно только само видео. Проверено спайком (public/spike.html).
      className="absolute border-0"
      style={{ height: '120%', top: '-12%', width: '200%', left: '-50%' }}
    />
  );
}

function CarouselMedia({
  images,
  audio,
  active,
  soundOn,
  onPlaying,
  onProgress,
}: {
  images: string[];
  audio: string | null;
  active: boolean;
  soundOn: boolean;
  onPlaying: () => void;
  onProgress: (p: number) => void;
}) {
  const [index, setIndex] = useState(0);
  const audioRef = useRef<HTMLAudioElement>(null);
  const reported = useRef(false);

  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setIndex((i) => (i + 1) % images.length), 3000);
    return () => clearInterval(id);
  }, [active, images.length]);

  useEffect(() => onProgress(images.length > 1 ? index / (images.length - 1) : 1), [index, images.length, onProgress]);

  useEffect(() => {
    const a = audioRef.current;
    if (!a) return;
    a.muted = !soundOn;
    if (active) void a.play().catch(() => {});
    else a.pause();
  }, [active, soundOn]);

  return (
    <div className="absolute inset-0 overflow-hidden bg-black">
      <div
        className="flex h-full transition-transform duration-500 ease-out"
        style={{ width: `${images.length * 100}%`, transform: `translateX(-${(index * 100) / images.length}%)` }}
      >
        {images.map((src, i) => (
          <div key={src + i} className="relative h-full" style={{ width: `${100 / images.length}%` }}>
            <img src={mediaUrl(src)} alt="" aria-hidden className="absolute inset-0 size-full scale-110 object-cover blur-2xl brightness-50" />
            <img
              src={mediaUrl(src)}
              alt={`Картинка ${i + 1}`}
              className="relative size-full object-contain"
              onLoad={() => {
                if (i === 0 && !reported.current) {
                  reported.current = true;
                  if (active) onPlaying();
                }
              }}
            />
          </div>
        ))}
      </div>
      {images.length > 1 && (
        <div className="absolute inset-x-0 bottom-[7.5rem] flex justify-center gap-1.5">
          {images.map((_, i) => (
            <span key={i} className={`h-1.5 rounded-full transition-all ${i === index ? 'w-4 bg-white' : 'w-1.5 bg-white/50'}`} />
          ))}
        </div>
      )}
      {audio && <audio ref={audioRef} src={mediaUrl(audio)} loop preload="auto" />}
    </div>
  );
}

function Action({ icon, label }: { icon: React.ReactNode; label: string }) {
  return (
    <div className="flex flex-col items-center gap-1">
      <span className="grid size-12 place-items-center rounded-full bg-black/25 text-white drop-shadow">{icon}</span>
      <span className="text-shadow text-xs font-semibold">{label}</span>
    </div>
  );
}

export interface SlideProps {
  post: Post;
  active: boolean;
  soundOn: boolean;
  /** null — «???», иначе имя владельца поста. */
  /** Подпись после раскрытия: «Аня репостнул(а)», «Аня и Боря репостнули». */
  revealLabel: string | null;
  onPlaying: () => void;
  onError: (msg: string) => void;
  /** Сколько видео осталось до конца первого показа, мс. Для карусели не зовётся. */
  onVideoLeft: (leftMs: number) => void;
}

export function FeedSlide({ post, active, soundOn, revealLabel, onPlaying, onError, onVideoLeft }: SlideProps) {
  const [progress, setProgress] = useState(0);
  const author = post.authorNickname || post.authorUniqueId;
  const bg = post.type === 'photo' && post.images[0] ? mediaUrl(post.images[0]) : post.cover;

  return (
    <div className="absolute inset-0 flex items-center justify-center overflow-hidden">
      {/* Размытая копия по бокам, как в ленте на большом экране */}
      {bg && <img src={bg} alt="" aria-hidden className="absolute inset-0 size-full scale-125 object-cover opacity-50 blur-3xl" referrerPolicy="no-referrer" />}
      <div className="absolute inset-0 bg-black/40" />

      <div className="relative aspect-[9/16] h-full max-h-full overflow-hidden bg-black shadow-2xl sm:rounded-2xl">
        {post.type === 'video' ? (
          <VideoMedia id={post.id} active={active} soundOn={soundOn} onPlaying={onPlaying} onError={onError} onProgress={setProgress} onVideoLeft={onVideoLeft} />
        ) : (
          <CarouselMedia
            images={post.images}
            audio={post.audio}
            active={active}
            soundOn={soundOn}
            onPlaying={onPlaying}
            onProgress={setProgress}
          />
        )}

        {/* Затемнение снизу под подпись */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-2/5 bg-gradient-to-t from-black/70 to-transparent" />

        {/* Колонка справа */}
        <div className="absolute bottom-28 right-2.5 flex flex-col items-center gap-4">
          <div className="relative mb-3">
            <Avatar name={author} src={post.authorAvatar || undefined} size={50} ring />
            <PlusBadge />
          </div>
          <Action icon={<HeartIcon size={34} />} label={compact(post.stats.likes)} />
          <Action icon={<CommentIcon size={32} />} label={compact(post.stats.comments)} />
          <Action icon={<BookmarkIcon size={30} />} label={compact(post.stats.saves)} />
          <Action icon={<ShareIcon size={32} />} label={compact(post.stats.shares)} />
          <div className="disc-spin mt-1 grid size-12 place-items-center rounded-full bg-[conic-gradient(#222,#444,#222,#444,#222)] ring-8 ring-black/60">
            <Avatar name={author} src={post.authorAvatar || undefined} size={24} />
          </div>
        </div>

        {/* Подпись */}
        <div className="absolute inset-x-0 bottom-5 space-y-1.5 pl-4 pr-20">
          <div
            key={revealLabel ?? 'hidden'}
            className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-sm font-semibold ${
              revealLabel ? 'pop-in bg-brand text-white' : 'bg-white/20 text-white backdrop-blur'
            }`}
          >
            <KindIcon kind={post.kind} size={15} />
            {revealLabel ?? `??? ${KIND_VERB[post.kind ?? 'repost']}`}
          </div>
          <div className="text-shadow text-[17px] font-bold">{author}</div>
          {post.desc && <p className="text-shadow line-clamp-2 text-[15px] leading-snug">{post.desc}</p>}
          <div className="flex items-center gap-2 overflow-hidden text-sm">
            <MusicNote />
            <div className="relative w-44 overflow-hidden">
              <div className="marquee flex w-max gap-8 whitespace-nowrap">
                <span>{post.musicTitle || 'оригинальный звук'}</span>
                <span>{post.musicTitle || 'оригинальный звук'}</span>
              </div>
            </div>
          </div>
        </div>

        {/* Полоска прогресса */}
        <div className="absolute inset-x-0 bottom-0 h-0.5 bg-white/20">
          <div className="h-full bg-white/90 transition-[width] duration-300" style={{ width: `${Math.min(100, progress * 100)}%` }} />
        </div>
      </div>
    </div>
  );
}

/** Свайп вверх при смене поста: старый уезжает вверх, новый приезжает снизу. */
export function Feed({
  slideKey,
  render,
}: {
  slideKey: string;
  render: (active: boolean) => React.ReactNode;
}) {
  const [slides, setSlides] = useState<{ key: string; node: (active: boolean) => React.ReactNode; leaving: boolean }[]>([
    { key: slideKey, node: render, leaving: false },
  ]);
  const [entered, setEntered] = useState(true);

  useEffect(() => {
    setSlides((prev) => {
      if (prev[prev.length - 1]?.key === slideKey) {
        // Тот же пост: обновляем отрисовку (раскрытие, звук).
        return prev.map((s) => (s.key === slideKey ? { ...s, node: render } : s));
      }
      setEntered(false);
      requestAnimationFrame(() => requestAnimationFrame(() => setEntered(true)));
      return [...prev.filter((s) => !s.leaving).map((s) => ({ ...s, leaving: true })), { key: slideKey, node: render, leaving: false }];
    });
  }, [slideKey, render]);

  useEffect(() => {
    if (!slides.some((s) => s.leaving)) return;
    const id = setTimeout(() => setSlides((prev) => prev.filter((s) => !s.leaving)), 650);
    return () => clearTimeout(id);
  }, [slides]);

  return (
    <div className="absolute inset-0 overflow-hidden">
      {slides.map((s) => (
        <div
          key={s.key}
          className="absolute inset-0 transition-transform duration-[600ms] ease-[cubic-bezier(.2,.8,.2,1)]"
          style={{ transform: s.leaving ? (entered ? 'translateY(-100%)' : 'translateY(0)') : entered ? 'translateY(0)' : 'translateY(100%)' }}
        >
          {s.node(!s.leaving)}
        </div>
      ))}
    </div>
  );
}
