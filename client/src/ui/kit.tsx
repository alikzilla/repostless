import { useEffect, useState, type SVGProps } from 'react';
import QRCode from 'qrcode';

// ─── Иконки ленты: свои, нарисованные по мотивам, не файлы TikTok ───

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

export function HeartIcon({ size = 40, ...p }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="currentColor" {...p}>
      <path d="M24 42.5c-.6 0-1.2-.2-1.7-.6C12.6 34 5 27.1 5 18.3 5 12 9.8 7 15.8 7c3.4 0 6.4 1.7 8.2 4.3C25.8 8.7 28.8 7 32.2 7 38.2 7 43 12 43 18.3c0 8.8-7.6 15.7-17.3 23.6-.5.4-1.1.6-1.7.6Z" />
    </svg>
  );
}

export function CommentIcon({ size = 40, ...p }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="currentColor" {...p}>
      <path d="M24 5C12.4 5 4 12.8 4 22.4c0 5.3 2.6 10 6.8 13.2l-1.6 6.3c-.2.9.7 1.6 1.5 1.1l7.6-4.2c1.8.4 3.7.6 5.7.6 11.6 0 20-7.8 20-17.4S35.6 5 24 5Zm-9 20.4a3 3 0 1 1 0-6 3 3 0 0 1 0 6Zm9 0a3 3 0 1 1 0-6 3 3 0 0 1 0 6Zm9 0a3 3 0 1 1 0-6 3 3 0 0 1 0 6Z" />
    </svg>
  );
}

export function BookmarkIcon({ size = 40, ...p }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="currentColor" {...p}>
      <path d="M11 4.5h26c1.7 0 3 1.3 3 3v35.1c0 1.2-1.4 1.9-2.4 1.2L24 34.4 10.4 43.8c-1 .7-2.4 0-2.4-1.2V7.5c0-1.7 1.3-3 3-3Z" />
    </svg>
  );
}

export function ShareIcon({ size = 40, ...p }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="currentColor" {...p}>
      <path d="M26.6 6.4c-.9-.8-2.3-.2-2.3 1v8.3C11.5 16.6 4.5 25.2 4 39.4c0 1 1.2 1.5 1.9.7 4.4-5.6 9.5-8.5 18.4-8.8v8.4c0 1.2 1.4 1.8 2.3 1l16.2-15.4c.6-.6.6-1.6 0-2.2L26.6 6.4Z" />
    </svg>
  );
}

export function RepostIcon({ size = 18, ...p }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" {...p}>
      <path d="M17 2.5 20.5 6 17 9.5" />
      <path d="M3.5 11.5V10a4 4 0 0 1 4-4h13" />
      <path d="M7 21.5 3.5 18 7 14.5" />
      <path d="M20.5 12.5V14a4 4 0 0 1-4 4h-13" />
    </svg>
  );
}

/** Репост или лайк: значок для плашки «??? репостнул(а)» / «??? лайкнул(а)». */
export function KindIcon({ kind, size = 16 }: { kind: 'repost' | 'like' | undefined; size?: number }) {
  return kind === 'like' ? <HeartIcon size={size} /> : <RepostIcon size={size} />;
}

/** Знак игры: вопрос, у которого крючок — стрелка репоста (docs/brand). Цвет — currentColor. */
export function LogoMark({ size = 24, className }: { size?: number; className?: string }) {
  return (
    <svg viewBox="7.50 4.00 29.50 41.50" height={size} className={className} aria-hidden fill="currentColor">
      <path d="M7.5 21 11.36 20.04C10.09 14.75 12.24 9.22 16.78 6.19C21.41 3.1 27.5 3.3 31.91 6.69C36.33 10.08 38.1 15.9 36.31 21.18C34.91 25.31 31.56 28.39 27.5 29.52V32H20.5V23H24C26.57 23 28.86 21.36 29.68 18.93C30.51 16.49 29.69 13.8 27.65 12.24C25.61 10.68 22.8 10.58 20.67 12.01C18.59 13.4 17.6 15.92 18.15 18.34L19.5 18L15.5 29ZM28.5 41C28.5 43.49 26.49 45.5 24 45.5C21.51 45.5 19.5 43.49 19.5 41C19.5 38.51 21.51 36.5 24 36.5C26.49 36.5 28.5 38.51 28.5 41Z" />
    </svg>
  );
}

/** Знак и название рядом. */
export function Logo({ size = 28, className = '' }: { size?: number; className?: string }) {
  return (
    <span className={`inline-flex items-center whitespace-nowrap font-display font-extrabold tracking-tight ${className}`} style={{ fontSize: size, gap: size * 0.35 }}>
      <LogoMark size={size * 1.15} className="text-brand" />
      <span>Чей репост?</span>
    </span>
  );
}

export function MusicNote({ size = 16, ...p }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" {...p}>
      <path d="M19 3v12.6a3.4 3.4 0 1 1-2-3.1V7.4L9 9v8.6a3.4 3.4 0 1 1-2-3.1V6.2c0-.5.3-.9.8-1l10-2.2c.6-.1 1.2.4 1.2 1Z" />
    </svg>
  );
}

export function PlusBadge() {
  return (
    <span className="absolute -bottom-2.5 left-1/2 grid size-6 -translate-x-1/2 place-items-center rounded-full bg-brand text-white shadow">
      <svg width={14} height={14} viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3.5} strokeLinecap="round">
        <path d="M12 5v14M5 12h14" />
      </svg>
    </span>
  );
}

// ─── Числа как в ленте: 12.3K, 1.2M ───────────────────────────────

export function compact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1).replace(/\.0$/, '')}M`;
  if (n >= 10_000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}K`;
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}K`;
  return String(n);
}

// ─── Аватар из имени ───────────────────────────────────────────────

const AVATAR_COLORS = ['#fe2c55', '#25c2ee', '#ffb703', '#8b5cf6', '#10b981', '#f97316', '#ec4899', '#3b82f6'];

export function hashColor(seed: string): string {
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length]!;
}

export function Avatar({ name, size = 48, src, ring = false }: { name: string; size?: number; src?: string; ring?: boolean }) {
  const [broken, setBroken] = useState(false);
  const style = { width: size, height: size, fontSize: size * 0.42 };
  const cls = `grid shrink-0 place-items-center overflow-hidden rounded-full font-bold text-white ${ring ? 'ring-2 ring-white' : ''}`;
  if (src && !broken)
    return <img src={src} alt="" style={style} className={`${cls} object-cover`} onError={() => setBroken(true)} referrerPolicy="no-referrer" />;
  return (
    <span style={{ ...style, background: hashColor(name) }} className={cls}>
      {name.trim().charAt(0).toUpperCase() || '?'}
    </span>
  );
}

// ─── QR-код рисуется на клиенте ────────────────────────────────────

export function QrCode({ value, size = 220 }: { value: string; size?: number }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void QRCode.toDataURL(value, { width: size * 2, margin: 1, color: { dark: '#000000', light: '#ffffff' } }).then(
      (u) => alive && setUrl(u),
    );
    return () => {
      alive = false;
    };
  }, [value, size]);
  return url ? (
    <img src={url} width={size} height={size} alt={`QR-код: ${value}`} className="rounded-2xl" />
  ) : (
    <div style={{ width: size, height: size }} className="rounded-2xl bg-white/10" />
  );
}

// ─── Адрес для гостей ──────────────────────────────────────────────

/** Адрес в локальной сети от сервера: `localhost` на ноутбуке гостям не подходит. */
export function usePublicUrl(): string {
  const [url, setUrl] = useState(() => window.location.origin);
  useEffect(() => {
    void fetch('/api/info')
      .then((r) => r.json())
      .then((j: { publicUrl?: string }) => {
        if (!j.publicUrl) return;
        // В режиме разработки клиент на порту Vite, сервер на своём: берём хост сервера и наш порт.
        const u = new URL(j.publicUrl);
        if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
          u.port = window.location.port;
          setUrl(u.origin);
        } else setUrl(window.location.origin);
      })
      .catch(() => {});
  }, []);
  return url;
}

export function Spinner({ size = 18 }: { size?: number }) {
  return (
    <span
      style={{ width: size, height: size }}
      className="inline-block animate-spin rounded-full border-2 border-white/25 border-t-white"
    />
  );
}

export function ConnectionBanner({ connected }: { connected: boolean }) {
  if (connected) return null;
  return (
    <div className="fixed inset-x-0 top-0 z-50 flex items-center justify-center gap-2 bg-brand py-1.5 text-sm font-semibold">
      <Spinner size={14} /> Нет связи с сервером, переподключаюсь…
    </div>
  );
}
