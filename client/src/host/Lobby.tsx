// Лобби ведущего: слева код комнаты и колода игроков, справа настройки и «Начать».

import {
  PER_PLAYER_RANGE,
  plural,
  POSTS,
  SOURCE_LABEL,
  TIMER_RANGE,
  WATCH_LABEL,
  type HostAction,
  type HostView,
  type SourceMode,
  type WatchMode,
} from '@rg/shared';
import { QrCode, usePublicUrl } from '../ui/kit';
import { FOCUS, Range, RoomCode, Segmented, ShareLink } from './parts';
import { PlayerCard } from './PlayerCard';

const MAX_PLAYERS = 8;

export function Lobby({ view, act }: { view: HostView; act: (a: HostAction) => void }) {
  const base = usePublicUrl();
  const joinUrl = `${base}/join?code=${view.code}`;
  const unconfirmed = view.players.filter((p) => !p.confirmed).length;

  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="min-w-0 space-y-10">
        {/* Вход: то, что ведущий показывает гостям первым делом. */}
        <section aria-labelledby="join-title" className="flex flex-wrap items-center gap-x-10 gap-y-6">
          <div className="space-y-4">
            <h2 id="join-title" className="text-base text-white/70">
              Гости входят по коду на {base.replace(/^https?:\/\//, '')}
            </h2>
            <RoomCode code={view.code} />
            <div className="flex flex-wrap items-center gap-3">
              <ShareLink url={joinUrl} code={view.code} />
              <span className="text-sm text-white/50">или QR рядом и на доске</span>
            </div>
          </div>
          <div className="rounded-2xl bg-paper p-2.5">
            <QrCode value={joinUrl} size={156} />
          </div>
        </section>

        {!view.agentOnline && (
          <div className="rounded-2xl border border-brand/50 bg-brand/10 p-5" role="status">
            <div className="font-bold">Ноутбук ведущего не на связи, репосты пока не ищутся</div>
            <p className="mt-1.5 max-w-[68ch] text-sm leading-relaxed text-white/70">
              Запустите на нём <code className="rounded bg-black/40 px-1.5 py-0.5">npm run agent</code> (для демо{' '}
              <code className="rounded bg-black/40 px-1.5 py-0.5">npm run agent:demo</code>). Гости уже могут входить: поиск начнётся, как
              только ноутбук подключится.
            </p>
          </div>
        )}

        <section aria-labelledby="players-title">
          <div className="mb-5 flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <h2 id="players-title" className="font-display text-2xl font-bold">
              Игроки <span className="text-white/40 tabular-nums">{view.players.length}/{MAX_PLAYERS}</span>
            </h2>
            {unconfirmed > 0 && (
              <p className="text-sm text-white/60">
                Красные карточки ещё не нажали «Да, это я» на телефоне. Начать можно и без этого.
              </p>
            )}
          </div>
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-4">
            {view.players.map((p) => (
              <PlayerCard key={p.id} p={p} act={act} />
            ))}
            {view.players.length === 0 && (
              <li className="col-span-full grid min-h-[15.5rem] place-items-center rounded-2xl border-2 border-dashed border-white/15 p-8 text-center">
                <p className="max-w-sm leading-relaxed text-white/60">
                  Пока никого. Гости сканируют QR или вводят код. Вы тоже играете: войдите со своего телефона.
                </p>
              </li>
            )}
            {view.mock && view.players.length > 0 && view.players.length < MAX_PLAYERS && (
              <li>
                <button
                  type="button"
                  onClick={() => act({ type: 'addBots' })}
                  className={`flex min-h-[15.5rem] w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-white/15 p-4 text-center text-white/60 transition-colors hover:border-white/40 hover:text-white ${FOCUS}`}
                >
                  <span className="font-display text-3xl">+</span>
                  <span className="text-sm font-semibold">Тестовые игроки</span>
                  <span className="text-xs">голосуют сами</span>
                </button>
              </li>
            )}
          </ul>
          {view.mock && view.players.length === 0 && (
            <button type="button" onClick={() => act({ type: 'addBots' })} className={`mt-4 text-sm text-white/60 underline underline-offset-4 hover:text-white ${FOCUS}`}>
              Добавить тестовых игроков, они голосуют сами
            </button>
          )}
          {view.players.some((p) => p.scrape.status === 'login' || p.scrape.repostsNeedLogin) && (
            <p className="mt-4 max-w-[68ch] text-sm text-white/60">
              Репосты TikTok нашему браузеру не отдаёт, их собирает Apify (бесплатно, $5 в месяц). Впишите{' '}
              <code className="text-white/80">APIFY_TOKEN</code> в .env на ноутбуке ведущего, перезапустите агент и нажмите «Повторить» у игрока.
            </p>
          )}
          {view.players.some((p) => p.scrape.status === 'captcha') && (
            <p className="mt-4 max-w-[68ch] text-sm text-white/60">
              «Решить капчу» откроет окно браузера на ноутбуке ведущего. Решите пазл, дальше поиск пойдёт сам.
            </p>
          )}
        </section>
      </div>

      <aside className="space-y-4 lg:sticky lg:top-6 lg:self-start">
        <div className="space-y-6 rounded-2xl border border-white/10 p-5">
          <Segmented<WatchMode>
            label="Где смотрим посты"
            value={view.settings.watch}
            options={(['board', 'phones'] as const).map((m) => ({ value: m, label: WATCH_LABEL[m] }))}
            onChange={(watch) => act({ type: 'settings', settings: { watch } })}
            hint={
              view.settings.watch === 'phones'
                ? 'Каждый видит пост у себя на телефоне, общий экран не нужен.'
                : 'Все в одной комнате и смотрят доску на телевизоре.'
            }
          />
          <Segmented<SourceMode>
            label="Что угадываем"
            value={view.settings.source}
            options={(['reposts', 'likes', 'both'] as const).map((m) => ({ value: m, label: SOURCE_LABEL[m] }))}
            onChange={(source) => act({ type: 'settings', settings: { source } })}
          />
          <Range
            label="Постов на человека"
            value={view.settings.perPlayer}
            range={PER_PLAYER_RANGE}
            onChange={(v) => act({ type: 'settings', settings: { perPlayer: v } })}
          />
          <Range
            label="Время на ответ"
            unit="с"
            value={view.settings.timerSec}
            range={TIMER_RANGE}
            step={5}
            onChange={(v) => act({ type: 'settings', settings: { timerSec: v } })}
          />
        </div>

        <button
          type="button"
          disabled={!view.canStart}
          onClick={() => act({ type: 'start' })}
          className={`h-16 w-full rounded-2xl bg-brand font-display text-2xl font-extrabold transition-colors hover:bg-[#ff4468] disabled:cursor-not-allowed disabled:bg-white/8 disabled:text-white/35 ${FOCUS}`}
        >
          Начать
        </button>
        <p className="text-center text-sm leading-relaxed text-white/60" aria-live="polite">
          {view.startHint ??
            `В игре будет ${plural(view.poolPreview, POSTS)}${view.usedCount > 0 ? `, уже показанные (${view.usedCount}) не повторятся` : ''}`}
        </p>
      </aside>
    </div>
  );
}
