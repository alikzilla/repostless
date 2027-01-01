import { LIKES, plural, POSTS, REPOSTS, type ScrapeInfo } from '@repostless/shared';
import { Spinner } from '../ui/kit';

export const LABEL: Record<ScrapeInfo['status'], string> = {
  queued: 'ждёт сбора',
  running: 'ищем репосты и лайки',
  ok: '',
  private: 'закрыт или скрыт',
  not_found: 'нет такого ника',
  empty: 'ничего не нашли',
  captcha: 'помешала капча',
  login: 'нужен вход в TikTok',
  error: 'ошибка',
};

export const ICON: Record<ScrapeInfo['status'], string> = {
  queued: '⏳',
  running: '⏳',
  ok: '✅',
  private: '🔒',
  not_found: '❓',
  empty: '∅',
  captcha: '🧩',
  login: '🔑',
  error: '⚠️',
};

/** «6 репостов · 4 лайка»; у старого кэша без разбивки — «6 постов». */
export function foundText(info: ScrapeInfo): string {
  if (info.reposts === undefined && info.likes === undefined) return plural(info.count, POSTS);
  const parts = [];
  if (info.reposts) parts.push(plural(info.reposts, REPOSTS));
  if (info.likes) parts.push(plural(info.likes, LIKES));
  return parts.join(' · ') || plural(info.count, POSTS);
}

/** «12 из 20»: пока идёт сбор. Вкладку, которую не просили, не показываем. */
export function progressRows(info: ScrapeInfo): { label: string; have: number; want: number }[] {
  if (info.status !== 'running' || !info.want) return [];
  return [
    { label: 'Репосты', have: info.reposts ?? 0, want: info.want.reposts },
    { label: 'Лайки', have: info.likes ?? 0, want: info.want.likes },
  ].filter((r) => r.want > 0);
}

/** Сколько уже собрано: строка и полоска на каждый вид. Цвет текста — от места, где стоит. */
export function CollectProgress({ info, className = '' }: { info: ScrapeInfo; className?: string }) {
  const rows = progressRows(info);
  if (!rows.length) return null;
  return (
    <div className={`space-y-2 text-left text-sm font-semibold ${className}`}>
      {rows.map((r) => (
        <div key={r.label}>
          <div className="flex items-baseline justify-between gap-3 tabular-nums">
            <span>{r.label}</span>
            <span>
              {r.have} из {r.want}
            </span>
          </div>
          <div
            role="progressbar"
            aria-label={r.label}
            aria-valuemin={0}
            aria-valuemax={r.want}
            aria-valuenow={r.have}
            className="mt-1 h-1.5 overflow-hidden rounded-full bg-current/20"
          >
            <div className="h-full rounded-full bg-brand transition-[width] duration-500" style={{ width: `${(r.have / r.want) * 100}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Статус поиска: ⏳ ищем / ✅ 6 репостов · 4 лайка / 🔒 закрыт / ∅ пусто / ⚠️ ошибка / 🧩 капча. */
export function ScrapeBadge({ info, compact = false }: { info: ScrapeInfo; compact?: boolean }) {
  const busy = info.status === 'queued' || info.status === 'running';
  const text = info.status === 'ok' ? foundText(info) : LABEL[info.status];
  const tone =
    info.status === 'ok'
      ? 'bg-emerald-500/15 text-emerald-300'
      : busy
        ? 'bg-white/10 text-white/80'
        : 'bg-amber-500/15 text-amber-200';
  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-sm font-semibold ${tone}`}>
      {busy ? <Spinner size={13} /> : <span aria-hidden>{ICON[info.status]}</span>}
      {!compact && text}
    </span>
  );
}
