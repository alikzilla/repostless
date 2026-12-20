import type { ScrapeInfo } from '@rg/shared';
import { Spinner } from '../ui/kit';

const LABEL: Record<ScrapeInfo['status'], string> = {
  queued: 'в очереди',
  running: 'ищем репосты',
  ok: '',
  private: 'закрыт или скрыт',
  not_found: 'нет такого ника',
  empty: 'нет репостов',
  captcha: 'капча на ноутбуке',
  error: 'ошибка',
};

const ICON: Record<ScrapeInfo['status'], string> = {
  queued: '⏳',
  running: '⏳',
  ok: '✅',
  private: '🔒',
  not_found: '❓',
  empty: '∅',
  captcha: '🧩',
  error: '⚠️',
};

/** Статус поиска репостов: ⏳ ищем / ✅ N / 🔒 закрыт / ∅ пусто / ⚠️ ошибка / 🧩 капча. */
export function ScrapeBadge({ info, compact = false }: { info: ScrapeInfo; compact?: boolean }) {
  const busy = info.status === 'queued' || info.status === 'running';
  const text = info.status === 'ok' ? `${info.count} репостов` : LABEL[info.status];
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
