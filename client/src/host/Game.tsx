// Идущая партия на пульте: что сейчас на доске, сколько ответили, управление.
// Кто владелец поста, пульт не показывает до раскрытия: ведущий тоже играет.

import { ownersPhrase, type HostAction, type HostView } from '@repostless/shared';
import { useServerNow } from '../net/socket';
import { Btn, Kbd, Standings } from './parts';

const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

export function Game({ view, act }: { view: HostView; act: (a: HostAction) => void }) {
  const round = view.round!;
  const now = useServerNow(4);
  const remaining = round.pausedRemaining ?? (round.deadline ? Math.max(0, round.deadline - now) : null);
  const revealed = view.phase === 'reveal';
  const paused = round.pausedRemaining !== null;
  const last = round.index + 1 >= round.total;
  const seconds = remaining !== null ? Math.ceil(remaining / 1000) : null;

  const videoLeft = round.videoEndsAt !== null ? Math.max(0, Math.ceil((round.videoEndsAt - now) / 1000)) : null;

  const status = revealed
    ? ownersPhrase(round.reveal?.owners ?? [])
    : paused
      ? 'Пауза'
      : round.voteOpen
        ? 'Голосуют'
        : 'Ждём, пока пост заиграет на доске';

  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <section className="min-w-0 space-y-8" aria-live="polite">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <p className="text-white/60">
              Раунд <span className="font-display font-bold text-white tabular-nums">{round.index + 1}</span> из {round.total},{' '}
              {round.post.type === 'photo' ? 'карусель' : 'видео'}
            </p>
            <h2 className={`mt-2 font-display font-extrabold leading-tight ${revealed ? 'text-4xl text-brand-2' : 'text-4xl'}`}>{status}</h2>
          </div>
          {!revealed && round.voteOpen && seconds !== null && (
            <div className={`font-display text-8xl font-extrabold leading-none tabular-nums ${paused ? 'text-white/30' : ''}`} aria-label={`Осталось ${seconds} секунд`}>
              {seconds}
            </div>
          )}
        </div>

        {!revealed && (
          <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
            <div
              className="h-full bg-brand-2 transition-[width] duration-300 ease-linear"
              style={{ width: `${round.voteOpen && remaining !== null ? (remaining / round.timerMs) * 100 : 100}%` }}
            />
          </div>
        )}

        {/* Кто уже ответил — только количество: карточки переворачиваются рубашкой по мере голосов. */}
        {!revealed && (
          <div>
            <p className="mb-3 text-white/70">
              Ответили <b className="text-white tabular-nums">{round.voted}</b> из {round.eligible}
            </p>
            <ul className="flex flex-wrap gap-2" aria-hidden>
              {Array.from({ length: round.eligible }, (_, i) => (
                <li
                  key={i}
                  className={`h-14 w-10 rounded-lg ${i < round.voted ? 'card-back pop-in' : 'border-2 border-dashed border-white/20'}`}
                />
              ))}
            </ul>
          </div>
        )}

        {/* Видео бывает длиннее таймера: ведущий видит, когда «Дальше» его не оборвёт. */}
        {videoLeft !== null && (
          <p className="text-lg text-white/70">
            {videoLeft > 0 ? (
              <>
                До конца видео <b className="font-display text-white tabular-nums">{clock(videoLeft)}</b>
              </>
            ) : (
              'Видео доиграло до конца'
            )}
          </p>
        )}

        <div className="flex flex-wrap gap-3">
          <Btn size="lg" tone="accent" onClick={() => act({ type: 'next' })}>
            {revealed ? (last ? 'К итогам' : 'Дальше') : 'Раскрыть'} <Kbd>Пробел</Kbd>
          </Btn>
          {!revealed && (
            <>
              <Btn size="lg" onClick={() => act({ type: 'pause' })}>
                {paused ? 'Продолжить' : 'Пауза'} <Kbd>P</Kbd>
              </Btn>
              <Btn size="lg" onClick={() => act({ type: 'skip' })}>
                Пропустить пост <Kbd>S</Kbd>
              </Btn>
            </>
          )}
          <Btn size="lg" onClick={() => confirm('Закончить игру и показать подиум?') && act({ type: 'end' })}>
            Закончить игру
          </Btn>
        </div>
        {!revealed && (
          <p className="max-w-[68ch] text-sm leading-relaxed text-white/50">
            «Пропустить пост», если он не играет на доске: он уйдёт без очков. Владельца пульт не показывает до раскрытия, ведь ведущий тоже играет.
          </p>
        )}
      </section>

      <aside className="lg:border-l lg:border-white/10 lg:pl-8">
        <h2 className="mb-3 font-display text-lg font-bold">Счёт</h2>
        <Standings view={view} />
      </aside>
    </div>
  );
}
