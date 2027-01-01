// Лобби ведущего: слева код комнаты и колода игроков, справа настройки и «Начать».

import {
  COLLECT_RANGE,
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
} from '@repostless/shared';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { store } from '../net/socket';
import { EXTENSION_URL, type Collector } from './collector';
import { CollectProgress } from '../board/ScrapeBadge';
import { isChromium } from './device';
import { InstallSteps } from './InstallSteps';
import { QrCode } from '../ui/kit';
import { FOCUS, Range, RoomCode, Segmented, ShareLink } from './parts';
import { PlayerCard } from './PlayerCard';

const MAX_PLAYERS = 8;

export function Lobby({ view, act, collector }: { view: HostView; act: (a: HostAction) => void; collector: Collector }) {
  const base = window.location.origin;
  const joinUrl = `${base}/join?code=${view.code}`;
  const { collect } = view.settings;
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

        <CollectPanel view={view} collector={collector} />

        <section aria-labelledby="players-title">
          <div className="mb-5 flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <h2 id="players-title" className="font-display text-2xl font-bold">
              Игроки <span className="text-white/40 tabular-nums">{view.players.length}/{MAX_PLAYERS}</span>
            </h2>
            {unconfirmed > 0 && (
              <p className="text-sm text-white/60">
                Красные карточки ещё не нажали «Да, это я» на телефоне.
              </p>
            )}
          </div>
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-4">
            {view.players.map((p) => (
              <PlayerCard
                key={p.id}
                p={p}
                act={act}
                retry={collector.ready && !collector.active ? () => collector.collect([p]) : null}
              />
            ))}
            {view.players.length === 0 && (
              <li className="col-span-full grid min-h-[15.5rem] place-items-center rounded-2xl border-2 border-dashed border-white/15 p-8 text-center">
                <p className="max-w-sm leading-relaxed text-white/60">
                  Пока никого. Гости сканируют QR или вводят код. Вы тоже играете: войдите со своего телефона.
                </p>
              </li>
            )}
          </ul>
          {view.players.some((p) => p.scrape.status === 'login' || p.scrape.repostsNeedLogin) && (
            <p className="mt-4 max-w-[68ch] text-sm text-white/60">
              TikTok показывает чужие репосты только после входа. Войдите на tiktok.com в этом браузере и нажмите «Повторить» у игрока.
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
          <fieldset className="space-y-4 border-t border-white/10 pt-5">
            <legend className="sr-only">Сколько собирать с профиля</legend>
            <Range
              label="Собирать репостов с игрока"
              value={collect.reposts}
              range={COLLECT_RANGE.reposts}
              step={5}
              onChange={(reposts) => act({ type: 'settings', settings: { collect: { ...collect, reposts } } })}
            />
            <Range
              label="Собирать лайков с игрока"
              value={collect.likes}
              range={COLLECT_RANGE.likes}
              step={5}
              onChange={(likes) => act({ type: 'settings', settings: { collect: { ...collect, likes } } })}
            />
            <p className="text-xs leading-relaxed text-white/50">
              Сбор остановится на этом числе. Чем оно меньше, тем быстрее, а большое нужно, чтобы сыграть несколько партий без повторов.
            </p>
          </fieldset>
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

const RISK_KEY = 'rg:risk';

/** Сбор репостов: кнопка, ход работы или подсказка, как поставить расширение. */
function CollectPanel({ view, collector }: { view: HostView; collector: Collector }) {
  const { ready, active, waiting } = collector;
  // Предупреждение о риске для аккаунта ведущий подтверждает один раз.
  const [agreed, setAgreed] = useState(() => store.get<boolean>(RISK_KEY) === true);
  if (!active && !collector.missing && !(ready && waiting.length)) return null;
  const confirmed = waiting.filter((p) => p.confirmed);
  const checking = waiting.filter((p) => !p.confirmed);
  const start = (players: typeof waiting) => {
    store.set(RISK_KEY, true);
    setAgreed(true);
    collector.collect(players);
  };
  const names = (players: typeof waiting) => players.map((p) => p.name).join(', ');
  const current = view.players.find((p) => p.id === active?.playerId);
  const button = `h-12 shrink-0 rounded-xl px-5 font-bold transition-colors ${FOCUS}`;
  return (
    <section className="flex flex-wrap items-center justify-between gap-x-8 gap-y-4 rounded-2xl border border-brand/50 bg-brand/10 p-5" role="status">
      {active ? (
        <>
          <div className="min-w-60 flex-1">
            <div className="font-bold">
              Собираю @{current?.nick}
              {waiting.length > 0 && `, потом ещё ${waiting.length}`}
            </div>
            <p className="mt-1 text-sm text-white/70">{active.text}</p>
            {current && <CollectProgress info={current.scrape} className="mt-3 max-w-md" />}
          </div>
          <button type="button" onClick={collector.cancel} className={`${button} bg-white/10 hover:bg-white/20`}>
            Остановить
          </button>
        </>
      ) : ready ? (
        <>
          <div className="max-w-[56ch]">
            <div className="font-bold">
              {confirmed.length > 0 ? `Можно собирать: ${names(confirmed)}` : `Проверяют свой ник на телефоне: ${names(checking)}`}
            </div>
            <p className="mt-1 text-sm leading-relaxed text-white/70">
              {confirmed.length > 0 && checking.length > 0 && `Ещё проверяют ник: ${names(checking)}. `}
              Откроется вкладка TikTok и закроется сама. Если появится капча, решите её там.
            </p>
            {collector.outdated && (
              <p className="mt-2 text-sm leading-relaxed text-white/70">
                <b className="text-white">Обновите расширение:</b> старое каждый раз листает до 40 репостов и 40 лайков и не показывает, сколько уже нашло.{' '}
                <a href={`${EXTENSION_URL}/archive/refs/heads/main.zip`} className={`rounded underline underline-offset-4 hover:text-white ${FOCUS}`}>
                  Скачайте архив
                </a>
                , замените им старую папку, нажмите ⟳ в chrome://extensions и обновите эту страницу.
              </p>
            )}
            {!agreed && (
              <p className="mt-2 text-sm leading-relaxed text-white/70">
                <b className="text-white">Автоматический сбор нарушает условия TikTok:</b> аккаунт, под которым вы вошли, могут ограничить. Лучше взять запасной.{' '}
                <Link to="/privacy" target="_blank" className={`whitespace-nowrap rounded underline underline-offset-4 hover:text-white ${FOCUS}`}>
                  Данные и условия
                </Link>
              </p>
            )}
          </div>
          {confirmed.length > 0 ? (
            <button type="button" onClick={() => start(confirmed)} className={`${button} bg-brand hover:bg-[#ff4468]`}>
              {agreed ? 'Собрать репосты' : 'Понятно, собрать репосты'}
            </button>
          ) : (
            <button type="button" onClick={() => start(checking)} className={`${button} bg-white/10 hover:bg-white/20`}>
              Собрать, не дожидаясь
            </button>
          )}
        </>
      ) : (
        <Setup />
      )}
    </section>
  );
}

/** Расширения нет: что сделать по шагам. */
function Setup() {
  const link = `rounded font-semibold text-white underline underline-offset-4 ${FOCUS}`;
  if (!isChromium())
    return (
      <div>
        <div className="font-bold">Откройте эту страницу в Chrome на компьютере</div>
        <p className="mt-1 max-w-[68ch] text-sm leading-relaxed text-white/70">Репосты собирает расширение Chrome, в этом браузере оно не работает.</p>
      </div>
    );
  return (
    <div>
      <div className="font-bold">Один раз поставьте расширение: оно собирает репосты</div>
      <InstallSteps className="mt-3 text-sm" />
      <p className="mt-3 text-sm text-white/70">
        Гости уже могут входить.{' '}
        <a href={EXTENSION_URL} target="_blank" rel="noreferrer" className={link}>
          Подробнее о расширении
        </a>
      </p>
    </div>
  );
}
