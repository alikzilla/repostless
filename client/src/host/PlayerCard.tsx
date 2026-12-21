// Игрок в лобби — вертикальная карточка, как кадр короткого видео. Пока гость не
// подтвердил свой ник («Это вы?»), карточка лежит рубашкой вверх; подтвердил —
// переворачивается лицом (знак игры — тоже перевёрнутая карточка).

import { useEffect, useRef, useState } from 'react';
import type { HostAction, PublicPlayer } from '@rg/shared';
import { LIKES, plural, REPOSTS, type ScrapeInfo } from '@rg/shared';
import { foundText, ICON, LABEL } from '../board/ScrapeBadge';
import { Avatar } from '../ui/kit';
import { FOCUS } from './parts';

/** Небольшой наклон, как у разложенных на столе карт; у каждого игрока свой. */
function tilt(id: string): number {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return ((h % 5) - 2) * 0.6;
}

export function PlayerCard({ p, act }: { p: PublicPlayer; act: (a: HostAction) => void }) {
  const busy = p.scrape.status === 'queued' || p.scrape.status === 'running';
  const few = p.scrape.status === 'ok' && p.scrape.count < 3;
  const faceDown = !p.confirmed;

  // Анимация переворота только в момент подтверждения, а не при каждой отрисовке.
  const was = useRef(p.confirmed);
  const [flip, setFlip] = useState(false);
  useEffect(() => {
    if (!was.current && p.confirmed) setFlip(true);
    was.current = p.confirmed;
  }, [p.confirmed]);

  const retry =
    p.scrape.status === 'captcha' ? (
      <SmallAction onClick={() => act({ type: 'retryScrape', playerId: p.id, fresh: true, headful: true })} strong={!faceDown}>
        Решить капчу
      </SmallAction>
    ) : !busy ? (
      <SmallAction onClick={() => act({ type: 'retryScrape', playerId: p.id, fresh: p.scrape.status === 'ok', headful: false })}>
        {p.scrape.status === 'ok' ? 'Обновить' : 'Повторить'}
      </SmallAction>
    ) : null;

  return (
    <li style={{ rotate: `${tilt(p.id)}deg` }} className={p.connected ? '' : 'opacity-50'}>
      <article
        className={`relative flex min-h-[15.5rem] flex-col rounded-2xl p-4 shadow-[0_10px_30px_-12px_rgba(0,0,0,0.8)] ${
          faceDown ? 'card-back text-white' : 'bg-paper text-ink'
        } ${flip ? 'card-flip' : ''}`}
        onAnimationEnd={() => setFlip(false)}
      >
        <button
          type="button"
          aria-label={`Убрать ${p.name} из игры`}
          title="Убрать из игры"
          onClick={() => confirm(`Убрать ${p.name} из игры?`) && act({ type: 'kick', playerId: p.id })}
          className={`absolute right-2 top-2 grid size-8 place-items-center rounded-lg transition-colors ${
            faceDown ? 'text-white/70 hover:bg-white/15' : 'text-ink/40 hover:bg-ink/8 hover:text-ink'
          } ${FOCUS}`}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden>
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>

        <div className="mt-2">
          <Avatar name={p.name} src={p.avatar ?? undefined} size={64} ring={faceDown} />
        </div>
        <div className="mt-3 min-w-0">
          <div className="truncate text-lg font-bold leading-tight">{p.name}</div>
          <a
            href={`https://www.tiktok.com/@${p.nick}`}
            target="_blank"
            rel="noreferrer"
            className={`block truncate text-sm hover:underline ${faceDown ? 'text-white/75' : 'text-ink/55'} ${FOCUS}`}
          >
            @{p.nick}
          </a>
        </div>

        <div className="mt-auto space-y-2 pt-4">
          {faceDown && <div className="text-xs font-semibold text-white/90">Ещё не подтвердил ник</div>}
          {!p.connected && <div className={`text-xs font-semibold ${faceDown ? 'text-white/90' : 'text-ink/55'}`}>Не в сети</div>}
          <ScrapeLine info={p.scrape} />
          {(few || retry) && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {few && (
                <label className="flex items-center gap-1.5 text-sm">
                  <input
                    type="checkbox"
                    className="accent-[#fe2c55]"
                    checked={p.includeFew}
                    onChange={(e) => act({ type: 'includeFew', playerId: p.id, include: e.target.checked })}
                  />
                  брать {p.scrape.count}
                </label>
              )}
              {retry}
            </div>
          )}
        </div>
      </article>
    </li>
  );
}

function SmallAction({ children, onClick, strong }: { children: React.ReactNode; onClick: () => void; strong?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-md text-sm font-semibold underline decoration-current/30 underline-offset-4 hover:decoration-current ${
        strong ? 'text-brand' : ''
      } ${FOCUS}`}
    >
      {children}
    </button>
  );
}

/** Итог поиска одной строкой: на узкой карточке плашка переносилась бы. Цвет — от карточки. */
function ScrapeLine({ info }: { info: ScrapeInfo }) {
  return (
    <div className="flex items-start gap-1.5 text-sm font-semibold leading-snug">
      <span aria-hidden className="shrink-0">
        {ICON[info.status]}
      </span>
      {info.status === 'ok' && (info.reposts !== undefined || info.likes !== undefined) ? (
        // Репосты и лайки — две строки: на узкой карточке одна строка переносилась бы посередине.
        <span>
          {!!info.reposts && <span className="block">{plural(info.reposts, REPOSTS)}</span>}
          {!!info.likes && <span className="block">{plural(info.likes, LIKES)}</span>}
          {!info.reposts && !info.likes && foundText(info)}
        </span>
      ) : (
        <span>{info.status === 'ok' ? foundText(info) : LABEL[info.status]}</span>
      )}
    </div>
  );
}
