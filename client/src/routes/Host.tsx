// Пульт ведущего (ноутбук). Ведущий тоже играет, поэтому владельца поста здесь не видно.

import { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import type { HostAction, HostView } from '@repostless/shared';
import { Game } from '../host/Game';
import { useCollector } from '../host/collector';
import { HOST_KEY, useGameKeys, type HostSession } from '../host/keys';
import { Lobby } from '../host/Lobby';
import { Btn, FOCUS, RoomCode, Standings } from '../host/parts';
import { call, store, useAttach, useConnected, useView } from '../net/socket';
import { ConnectionBanner, Logo } from '../ui/kit';

// Одна комната на страницу, даже если эффект запустится дважды (StrictMode, переподключение).
let creating: Promise<HostSession> | null = null;
function createOnce(): Promise<HostSession> {
  creating ??= call<HostSession, undefined>('host:create').then((s) => {
    store.set(HOST_KEY, s);
    return s;
  });
  return creating;
}

export default function Host() {
  const [session, setSession] = useState<HostSession | null>(() => store.get<HostSession>(HOST_KEY));
  const [error, setError] = useState<string | null>(null);
  const view = useView<HostView>();
  const connected = useConnected();

  const attach = useCallback(async () => {
    if (session) {
      try {
        await call('host:attach', session);
        return;
      } catch {
        store.del(HOST_KEY);
      }
    }
    const stored = store.get<HostSession>(HOST_KEY);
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

  const send = useCallback(
    (action: HostAction) => (session ? call('host:action', { ...session, action }) : Promise.reject(new Error('Нет комнаты'))),
    [session],
  );
  const collector = useCollector(view, session, send);

  useGameKeys(view?.phase, act);

  const newRoom = () => {
    if (!confirm('Создать новую комнату? Текущая игра останется на сервере, но пульт переключится.')) return;
    store.del(HOST_KEY);
    creating = null;
    setSession(null);
    void createOnce().then(setSession);
  };

  if (!view || !session) return <div className="grid h-full place-items-center text-dim">Создаю комнату…</div>;

  const playing = view.phase === 'round' || view.phase === 'reveal';
  return (
    <div className="min-h-full bg-ink">
      <ConnectionBanner connected={connected} />
      <header className="border-b border-white/10">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6 py-4 sm:px-10">
          <div className="flex items-center gap-5">
            <Link to="/" className={`rounded-lg ${FOCUS}`} aria-label="На главную">
              <Logo size={20} />
            </Link>
            {/* В лобби код крупно в самой странице; в игре — маленький здесь, чтобы опоздавшие могли войти. */}
            {view.phase !== 'lobby' && <RoomCode code={view.code} size="sm" />}
            {view.gameNo > 1 && <span className="text-sm text-white/50">Партия {view.gameNo}</span>}
          </div>
          <div className="flex items-center gap-2">
            <a
              href={`/board?code=${view.code}`}
              target="_blank"
              rel="noreferrer"
              className={`inline-flex h-9 items-center rounded-xl bg-paper px-4 text-sm font-semibold text-ink hover:bg-tint ${FOCUS}`}
            >
              Открыть доску
            </a>
            <Btn onClick={newRoom}>Новая комната</Btn>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-6 py-10 sm:px-10">
        {error && (
          <div className="mb-8 rounded-xl border border-brand/50 bg-brand/10 px-4 py-3 font-semibold" role="alert">
            {error}
          </div>
        )}
        {view.phase === 'lobby' && <Lobby view={view} act={act} collector={collector} />}
        {playing && <Game view={view} act={act} />}
        {view.phase === 'podium' && <Final view={view} act={act} onNewRoom={newRoom} />}
      </main>

      <footer className="pb-10 text-center text-sm text-white/50">
        <Link to="/join" className={`rounded underline underline-offset-4 hover:text-white ${FOCUS}`}>
          Войти как игрок с этого устройства
        </Link>
      </footer>
    </div>
  );
}

function Final({ view, act, onNewRoom }: { view: HostView; act: (a: HostAction) => void; onNewRoom: () => void }) {
  return (
    <div className="mx-auto max-w-xl">
      <h2 className="font-display text-5xl font-extrabold leading-tight">Партия окончена</h2>
      <p className="mt-3 max-w-[60ch] leading-relaxed text-white/60">
        Подиум на доске. Игроки остаются в комнате, следующая партия пойдёт с другими постами.
      </p>
      <div className="my-8">
        <Standings view={view} large />
      </div>
      <div className="flex flex-wrap gap-3">
        <Btn size="lg" tone="accent" onClick={() => act({ type: 'playAgain' })}>
          Играть ещё раз
        </Btn>
        <Btn size="lg" onClick={onNewRoom}>
          Новая комната
        </Btn>
      </div>
    </div>
  );
}
