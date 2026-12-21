// Пульт ведущего (ноутбук). Ведущий тоже играет, поэтому владельца поста здесь не видно.

import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ownersPhrase,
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
import { ScrapeBadge } from '../board/ScrapeBadge';
import { call, store, useAttach, useConnected, useServerNow, useView } from '../net/socket';
import { Avatar, ConnectionBanner, Logo, QrCode, usePublicUrl } from '../ui/kit';

interface HostSession {
  code: string;
  hostToken: string;
}
const KEY = 'rg:host';

// Одна комната на страницу, даже если эффект запустится дважды (StrictMode, переподключение).
let creating: Promise<HostSession> | null = null;
function createOnce(): Promise<HostSession> {
  creating ??= call<HostSession, undefined>('host:create').then((s) => {
    store.set(KEY, s);
    return s;
  });
  return creating;
}

export default function Host() {
  const [session, setSession] = useState<HostSession | null>(() => store.get<HostSession>(KEY));
  const [error, setError] = useState<string | null>(null);
  const view = useView<HostView>();
  const connected = useConnected();

  const attach = useCallback(async () => {
    if (session) {
      try {
        await call('host:attach', session);
        return;
      } catch {
        store.del(KEY);
      }
    }
    const stored = store.get<HostSession>(KEY);
    if (stored && stored.code !== session?.code) {
      setSession(stored);
      return;
    }
    setSession(await createOnce());
  }, [session]);
  useAttach(attach, (e) => setError(e.message));

  const act = useCallback(
    (action: HostAction) => {
      if (!session) return;
      setError(null);
      call('host:action', { ...session, action }).catch((e: Error) => setError(e.message));
    },
    [session],
  );

  // Клавиатура, как в Свояке: пробел — дальше, R — раскрыть, P — пауза, S — пропустить.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (!view || view.phase === 'lobby' || view.phase === 'podium') return;
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (e.code === 'Space') act({ type: 'next' });
      else if (e.code === 'KeyR') act({ type: 'revealNow' });
      else if (e.code === 'KeyP') act({ type: 'pause' });
      else if (e.code === 'KeyS') act({ type: 'skip' });
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [view, act]);

  const newRoom = () => {
    if (!confirm('Создать новую комнату? Текущая игра останется на сервере, но пульт переключится.')) return;
    store.del(KEY);
    creating = null;
    setSession(null);
    void createOnce().then(setSession);
  };

  if (!view || !session) return <div className="grid h-full place-items-center text-dim">Создаю комнату…</div>;

  return (
    <div className="min-h-full bg-ink">
      <ConnectionBanner connected={connected} />
      <header className="flex items-center justify-between border-b border-line px-8 py-4">
        <div className="flex items-center gap-4">
          <Logo size={22} />
          <span className="rounded-lg bg-white/10 px-3 py-1 font-mono text-lg font-bold tracking-widest">{view.code}</span>
          {view.gameNo > 1 && <span className="text-dim">партия {view.gameNo}</span>}
        </div>
        <div className="flex items-center gap-3">
          <a
            href={`/board?code=${view.code}`}
            target="_blank"
            rel="noreferrer"
            className="rounded-full bg-white px-5 py-2 font-bold text-black"
          >
            Открыть доску ↗
          </a>
          <button type="button" onClick={newRoom} className="rounded-full px-4 py-2 text-dim hover:bg-white/10">
            Новая комната
          </button>
        </div>
      </header>

      {error && (
        <div className="mx-8 mt-4 rounded-xl bg-brand/20 px-4 py-3 font-semibold text-brand" role="alert">
          {error}
        </div>
      )}

      <main className="mx-auto max-w-6xl p-8">
        {view.phase === 'lobby' && <LobbyControls view={view} act={act} />}
        {(view.phase === 'round' || view.phase === 'reveal') && <GameControls view={view} act={act} />}
        {view.phase === 'podium' && (
          <div className="space-y-6 text-center">
            <h2 className="text-4xl font-display font-extrabold">Партия окончена</h2>
            <p className="text-dim">Подиум на доске. Игроки остаются в комнате: можно сразу играть дальше, уже с другими постами.</p>
            <Standings view={view} />
            <div className="flex flex-wrap justify-center gap-3">
              <button type="button" onClick={() => act({ type: 'playAgain' })} className="rounded-full bg-brand px-8 py-3 text-lg font-bold">
                Играть ещё раз
              </button>
              <button type="button" onClick={newRoom} className="rounded-full bg-white/10 px-8 py-3 text-lg font-semibold hover:bg-white/20">
                Новая комната
              </button>
            </div>
          </div>
        )}
      </main>
      <footer className="pb-8 text-center text-sm text-dim">
        <Link to="/join" className="underline">
          Войти как игрок с этого устройства
        </Link>
      </footer>
    </div>
  );
}

function LobbyControls({ view, act }: { view: HostView; act: (a: HostAction) => void }) {
  const base = usePublicUrl();
  const joinUrl = `${base}/join?code=${view.code}`;
  return (
    <div className="grid gap-8 lg:grid-cols-[1fr_320px]">
      <section>
        {!view.agentOnline && (
          <div className="mb-4 rounded-2xl bg-brand/15 p-4 text-sm" role="status">
            <div className="font-bold text-brand">Ноутбук ведущего не на связи</div>
            <p className="mt-1 text-dim">
              Репосты ищет ваш ноутбук: на нём нужно запустить <code className="rounded bg-black/40 px-1.5">npm run agent</code> (или{' '}
              <code className="rounded bg-black/40 px-1.5">npm run agent:demo</code> для демо). Игроки уже могут входить, поиск начнётся,
              как только ноутбук подключится.
            </p>
          </div>
        )}
        <h2 className="mb-4 text-xl font-bold">Игроки · {view.players.length}</h2>
        {view.players.length === 0 && (
          <p className="rounded-2xl border-2 border-dashed border-line p-8 text-center text-dim">
            Пока никого. Гости сканируют QR справа или на доске. Вы тоже играете: войдите со своего телефона.
          </p>
        )}
        <ul className="space-y-2">
          {view.players.map((p) => {
            const busy = p.scrape.status === 'queued' || p.scrape.status === 'running';
            const few = p.scrape.status === 'ok' && p.scrape.count < 3;
            return (
              <li key={p.id} className="flex flex-wrap items-center gap-3 rounded-2xl bg-panel p-3 pr-4">
                <Avatar name={p.name} size={44} />
                <div className="min-w-0 flex-1">
                  <div className="font-bold">
                    {p.name} {!p.connected && <span className="text-sm font-normal text-dim">· не в сети</span>}
                  </div>
                  <a href={`https://www.tiktok.com/@${p.nick}`} target="_blank" rel="noreferrer" className="text-sm text-dim hover:underline">
                    @{p.nick}
                  </a>
                </div>
                <ScrapeBadge info={p.scrape} />
                {few && (
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={p.includeFew}
                      onChange={(e) => act({ type: 'includeFew', playerId: p.id, include: e.target.checked })}
                    />
                    брать {p.scrape.count}
                  </label>
                )}
                {p.scrape.status === 'captcha' && (
                  <Btn onClick={() => act({ type: 'retryScrape', playerId: p.id, fresh: true, headful: true })} accent>
                    Решить капчу
                  </Btn>
                )}
                {!busy && p.scrape.status !== 'captcha' && (
                  <Btn onClick={() => act({ type: 'retryScrape', playerId: p.id, fresh: p.scrape.status === 'ok', headful: false })}>
                    {p.scrape.status === 'ok' ? 'Обновить' : 'Повторить'}
                  </Btn>
                )}
                <Btn
                  onClick={() => confirm(`Убрать ${p.name} из игры?`) && act({ type: 'kick', playerId: p.id })}
                  title="Убрать игрока"
                >
                  ✕
                </Btn>
              </li>
            );
          })}
        </ul>
        {view.mock && view.players.length < 8 && (
          <button
            type="button"
            onClick={() => act({ type: 'addBots' })}
            className="mt-3 w-full rounded-2xl border-2 border-dashed border-line py-3 font-semibold text-dim hover:border-white/40 hover:text-white"
          >
            + Добавить тестовых игроков (голосуют сами)
          </button>
        )}
        {view.players.some((p) => p.scrape.status === 'captcha') && (
          <p className="mt-3 text-sm text-dim">
            «Решить капчу» откроет окно браузера на этом ноутбуке. Решите пазл, дальше скрапер всё сделает сам.
          </p>
        )}
      </section>

      <aside className="space-y-6">
        <div className="flex flex-col items-center gap-3 rounded-2xl bg-panel p-5">
          <div className="rounded-2xl bg-white p-2">
            <QrCode value={joinUrl} size={180} />
          </div>
          <div className="break-all text-center text-sm text-dim">{joinUrl.replace(/^https?:\/\//, '')}</div>
          <ShareLink url={joinUrl} code={view.code} />
        </div>

        <div className="space-y-4 rounded-2xl bg-panel p-5">
          <WatchPicker value={view.settings.watch} onChange={(watch) => act({ type: 'settings', settings: { watch } })} />
          <SourcePicker value={view.settings.source} onChange={(source) => act({ type: 'settings', settings: { source } })} />
          <Range
            label="Постов на человека"
            value={view.settings.perPlayer}
            range={PER_PLAYER_RANGE}
            onChange={(v) => act({ type: 'settings', settings: { perPlayer: v } })}
          />
          <Range
            label="Время на ответ, сек"
            value={view.settings.timerSec}
            range={TIMER_RANGE}
            step={5}
            onChange={(v) => act({ type: 'settings', settings: { timerSec: v } })}
          />
          <div className="text-sm text-dim">
            В игре будет {plural(view.poolPreview, POSTS)}
            {view.usedCount > 0 && <>. Уже показанные ({view.usedCount}) не повторятся</>}
          </div>
        </div>

        <button
          type="button"
          disabled={!view.canStart}
          onClick={() => act({ type: 'start' })}
          className="w-full rounded-2xl bg-brand py-4 text-xl font-display font-extrabold disabled:cursor-not-allowed disabled:opacity-40"
        >
          Начать
        </button>
        {view.startHint && <p className="text-center text-sm text-dim">{view.startHint}</p>}
      </aside>
    </div>
  );
}

function GameControls({ view, act }: { view: HostView; act: (a: HostAction) => void }) {
  const round = view.round!;
  const now = useServerNow(4);
  const remaining = round.pausedRemaining ?? (round.deadline ? Math.max(0, round.deadline - now) : null);
  const revealed = view.phase === 'reveal';
  const last = round.index + 1 >= round.total;
  return (
    <div className="grid gap-8 lg:grid-cols-[1fr_320px]">
      <section className="space-y-6">
        <div className="rounded-2xl bg-panel p-6">
          <div className="text-sm uppercase tracking-widest text-dim">
            Раунд {round.index + 1} из {round.total} · {round.post.type === 'photo' ? 'карусель' : 'видео'}
          </div>
          <div className="mt-2 text-3xl font-display font-extrabold">
            {revealed
              ? `Раскрыто: ${ownersPhrase(round.reveal?.owners ?? [])}`
              : round.pausedRemaining !== null
                ? 'Пауза'
                : round.voteOpen
                  ? `Голосование · ${remaining !== null ? Math.ceil(remaining / 1000) : ''} с`
                  : 'Ждём, пока пост заиграет на доске…'}
          </div>
          {!revealed && (
            <div className="mt-2 text-lg text-dim">
              Ответили {round.voted} из {round.eligible}
            </div>
          )}
        </div>
        <div className="flex flex-wrap gap-3">
          <Btn big accent onClick={() => act({ type: 'next' })}>
            {revealed ? (last ? 'К итогам' : 'Дальше') : 'Раскрыть'} <Kbd>Пробел</Kbd>
          </Btn>
          {!revealed && (
            <>
              <Btn big onClick={() => act({ type: 'pause' })}>
                {round.pausedRemaining !== null ? 'Продолжить' : 'Пауза'} <Kbd>P</Kbd>
              </Btn>
              <Btn big onClick={() => act({ type: 'skip' })}>
                Пропустить пост <Kbd>S</Kbd>
              </Btn>
            </>
          )}
          <Btn big onClick={() => confirm('Закончить игру и показать подиум?') && act({ type: 'end' })}>
            Закончить игру
          </Btn>
        </div>
        <p className="text-sm text-dim">
          «Пропустить» нужен, если пост не играет на доске: он уйдёт без очков. Кто владелец, пульт не показывает до раскрытия: ведущий
          тоже играет.
        </p>
      </section>
      <aside>
        <Standings view={view} />
      </aside>
    </div>
  );
}

function Standings({ view }: { view: HostView }) {
  const sorted = [...view.players].sort((a, b) => b.score - a.score);
  return (
    <ol className="space-y-1 rounded-2xl bg-panel p-4 text-left">
      {sorted.map((p, i) => (
        <li key={p.id} className={`flex items-center gap-3 py-1 ${p.connected ? '' : 'opacity-40'}`}>
          <span className="w-5 text-dim">{i + 1}</span>
          <Avatar name={p.name} size={28} />
          <span className="flex-1 truncate font-semibold">{p.name}</span>
          <span className="font-bold tabular-nums">{p.score}</span>
        </li>
      ))}
    </ol>
  );
}

/** Ссылка для тех, кто не рядом: отправить в чат или скопировать. */
function ShareLink({ url, code }: { url: string; code: string }) {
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
    <button type="button" onClick={() => void share()} className="w-full rounded-full bg-white/10 py-2 text-sm font-semibold hover:bg-white/20">
      {copied ? 'Ссылка скопирована' : 'Поделиться ссылкой'}
    </button>
  );
}

function WatchPicker({ value, onChange }: { value: WatchMode; onChange: (v: WatchMode) => void }) {
  const modes: WatchMode[] = ['board', 'phones'];
  return (
    <div>
      <div className="mb-1 text-sm">Где смотрим посты</div>
      <div className="grid grid-cols-2 gap-1 rounded-full bg-black/30 p-1" role="radiogroup">
        {modes.map((m) => (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={value === m}
            onClick={() => onChange(m)}
            className={`rounded-full py-1.5 text-sm font-semibold transition-colors ${value === m ? 'bg-brand text-white' : 'text-dim hover:text-white'}`}
          >
            {WATCH_LABEL[m]}
          </button>
        ))}
      </div>
      <p className="mt-1 text-xs text-dim">
        {value === 'phones' ? 'Онлайн: каждый видит пост у себя на телефоне, общий экран не нужен.' : 'Все в одной комнате и смотрят доску на ТВ.'}
      </p>
    </div>
  );
}

function SourcePicker({ value, onChange }: { value: SourceMode; onChange: (v: SourceMode) => void }) {
  const modes: SourceMode[] = ['reposts', 'likes', 'both'];
  return (
    <div>
      <div className="mb-1 text-sm">Что угадываем</div>
      <div className="grid grid-cols-3 gap-1 rounded-full bg-black/30 p-1" role="radiogroup">
        {modes.map((m) => (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={value === m}
            onClick={() => onChange(m)}
            className={`rounded-full py-1.5 text-sm font-semibold transition-colors ${value === m ? 'bg-brand text-white' : 'text-dim hover:text-white'}`}
          >
            {SOURCE_LABEL[m]}
          </button>
        ))}
      </div>
    </div>
  );
}

function Range({
  label,
  value,
  range,
  step = 1,
  onChange,
}: {
  label: string;
  value: number;
  range: readonly [number, number];
  step?: number;
  onChange: (v: number) => void;
}) {
  return (
    <label className="block">
      <div className="mb-1 flex justify-between text-sm">
        <span>{label}</span>
        <b>{value}</b>
      </div>
      <input
        type="range"
        min={range[0]}
        max={range[1]}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-[#fe2c55]"
      />
    </label>
  );
}

function Btn({
  children,
  onClick,
  accent,
  big,
  title,
}: {
  children: React.ReactNode;
  onClick: () => void;
  accent?: boolean;
  big?: boolean;
  title?: string;
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className={`inline-flex items-center gap-2 rounded-full font-semibold transition-colors ${big ? 'px-6 py-3 text-lg' : 'px-3 py-1.5 text-sm'} ${
        accent ? 'bg-brand text-white hover:bg-brand/85' : 'bg-white/10 hover:bg-white/20'
      }`}
    >
      {children}
    </button>
  );
}

function Kbd({ children }: { children: React.ReactNode }) {
  return <kbd className="rounded bg-black/30 px-1.5 py-0.5 font-mono text-xs opacity-80">{children}</kbd>;
}
