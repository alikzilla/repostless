// Мелкие детали пульта ведущего: кнопки, переключатели, код комнаты, таблица очков.

import { useState } from 'react';
import type { HostView } from '@rg/shared';
import { Avatar } from '../ui/kit';

/** Видимый фокус с клавиатуры: ведущий часто жмёт Tab и Пробел. */
export const FOCUS = 'outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-ink';

export function Btn({
  children,
  onClick,
  tone = 'quiet',
  size = 'sm',
  title,
  disabled,
}: {
  children: React.ReactNode;
  onClick: () => void;
  tone?: 'accent' | 'quiet' | 'paper';
  size?: 'sm' | 'lg';
  title?: string;
  disabled?: boolean;
}) {
  const tones = {
    accent: 'bg-brand text-white hover:bg-[#ff4468]',
    quiet: 'bg-white/8 text-white hover:bg-white/15',
    paper: 'bg-paper text-ink hover:bg-tint',
  } as const;
  const sizes = { sm: 'h-9 px-3.5 text-sm', lg: 'h-14 px-6 text-base' } as const;
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={onClick}
      className={`inline-flex items-center justify-center gap-2.5 rounded-xl font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${tones[tone]} ${sizes[size]} ${FOCUS}`}
    >
      {children}
    </button>
  );
}

export function Kbd({ children }: { children: React.ReactNode }) {
  return <kbd className="rounded-md border border-current/25 px-1.5 py-0.5 text-xs font-medium opacity-70">{children}</kbd>;
}

/** Код комнаты: четыре буквы, разложенные белыми карточками, — их видно с другого конца комнаты. */
export function RoomCode({ code, size = 'lg' }: { code: string; size?: 'lg' | 'sm' }) {
  const tile = size === 'lg' ? 'h-[5.5rem] w-16 text-5xl rounded-xl' : 'h-9 w-7 text-lg rounded-md';
  return (
    <span className="inline-flex gap-1.5" aria-label={`Код комнаты ${code.split('').join(' ')}`}>
      {code.split('').map((ch, i) => (
        <span
          key={i}
          aria-hidden
          className={`grid place-items-center bg-paper font-display font-extrabold text-ink ${tile}`}
          style={{ rotate: `${[-2, 1.5, -1, 2][i % 4]}deg` }}
        >
          {ch}
        </span>
      ))}
    </span>
  );
}

/** Выбор из нескольких вариантов: «Где смотрим», «Что угадываем». */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  hint,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  hint?: string;
}) {
  return (
    <fieldset>
      <legend className="mb-2 text-sm text-white/70">{label}</legend>
      <div className="flex gap-1 rounded-xl bg-black/40 p-1" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={value === o.value}
            onClick={() => onChange(o.value)}
            className={`min-h-10 flex-1 rounded-lg px-2 py-1.5 text-sm font-semibold leading-tight transition-colors ${FOCUS} ${
              value === o.value ? 'bg-paper text-ink' : 'text-white/60 hover:text-white'
            }`}
          >
            {o.label}
          </button>
        ))}
      </div>
      {hint && <p className="mt-2 text-xs leading-relaxed text-white/50">{hint}</p>}
    </fieldset>
  );
}

export function Range({
  label,
  value,
  range,
  step = 1,
  unit,
  onChange,
}: {
  label: string;
  value: number;
  range: readonly [number, number];
  step?: number;
  unit?: string;
  onChange: (v: number) => void;
}) {
  return (
    <label className="block">
      <span className="mb-2 flex items-baseline justify-between text-sm text-white/70">
        <span>{label}</span>
        <span className="font-display text-lg font-bold text-white tabular-nums">
          {value}
          {unit && <span className="ml-1 font-sans text-sm font-normal text-white/50">{unit}</span>}
        </span>
      </span>
      <input
        type="range"
        min={range[0]}
        max={range[1]}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className={`w-full accent-[#fe2c55] ${FOCUS}`}
      />
    </label>
  );
}

/** Ссылка для тех, кто не рядом: отправить в чат или скопировать. */
export function ShareLink({ url, code }: { url: string; code: string }) {
  const [copied, setCopied] = useState(false);
  const share = async () => {
    const text = `Заходи в Repostless, комната ${code}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: 'Repostless', text, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* отменили */
    }
  };
  return (
    <Btn onClick={() => void share()}>{copied ? 'Ссылка скопирована' : 'Поделиться ссылкой'}</Btn>
  );
}

/** Очки: у кого больше — выше. Отключившиеся бледнее. */
export function Standings({ view, large = false }: { view: HostView; large?: boolean }) {
  const sorted = [...view.players].sort((a, b) => b.score - a.score);
  return (
    <ol className="divide-y divide-white/8">
      {sorted.map((p, i) => (
        <li key={p.id} className={`flex items-center gap-3 ${large ? 'py-3' : 'py-2'} ${p.connected ? '' : 'opacity-40'}`}>
          <span className="w-6 font-display text-sm font-bold text-white/40 tabular-nums">{i + 1}</span>
          <Avatar name={p.name} src={p.avatar ?? undefined} size={large ? 40 : 30} />
          <span className={`flex-1 truncate font-semibold ${large ? 'text-lg' : ''}`}>{p.name}</span>
          <span className={`font-display font-bold tabular-nums ${large ? 'text-2xl' : 'text-base'}`}>{p.score}</span>
        </li>
      ))}
    </ol>
  );
}
