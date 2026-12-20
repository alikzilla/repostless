// Телефон игрока: плашки «🔁 Имя» прижаты к низу экрана, под большой палец.
// Экран владельца поста выглядит так же, отличается только бледная строка-подсказка.

import { useCallback, useEffect, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { GAME_TITLE, KIND_QUESTION, KIND_VERB, KIND_YOURS, type PlayerView } from '@rg/shared';
import { ScrapeBadge } from '../board/ScrapeBadge';
import { call, serverNow, socket, store, useAttach, useConnected, useServerNow, useView, useWakeLock } from '../net/socket';
import { Avatar, ConnectionBanner, KindIcon, RepostIcon } from '../ui/kit';
import { sfx } from '../ui/sounds';
import { PLAYER_KEY, type PlayerSession } from './Join';

export default function Play() {
  const session = store.get<PlayerSession>(PLAYER_KEY);
  const navigate = useNavigate();
  const view = useView<PlayerView>();
  const connected = useConnected();
  const [error, setError] = useState<string | null>(null);
  useWakeLock();

  const attach = useCallback(() => call('player:rejoin', { code: session!.code, token: session!.token }), [session?.token]);
  useAttach(session ? attach : null, (e) => {
    store.del(PLAYER_KEY);
    setError(e.message);
  });

  useEffect(() => {
    const onKicked = () => {
      store.del(PLAYER_KEY);
      navigate(`/join?code=${session?.code ?? ''}`);
    };
    socket.on('kicked', onKicked);
    return () => {
      socket.off('kicked', onKicked);
    };
  }, [navigate, session?.code]);

  if (!session) return <Navigate to="/join" replace />;
  if (error)
    return (
      <Shell>
        <div className="m-auto space-y-4 text-center">
          <p className="text-lg">{error}</p>
          <button type="button" className="rounded-xl bg-brand px-6 py-3 font-bold" onClick={() => navigate(`/join?code=${session.code}`)}>
            Войти заново
          </button>
        </div>
      </Shell>
    );
  if (!view) return <Shell><div className="m-auto text-dim">Подключаюсь…</div></Shell>;

  return (
    <Shell>
      <ConnectionBanner connected={connected} />
      <Header view={view} />
      {view.phase === 'lobby' && <Lobby view={view} />}
      {(view.phase === 'round' || view.phase === 'reveal') && view.round && <Round view={view} session={session} />}
      {view.phase === 'podium' && <Final view={view} />}
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto flex h-full max-w-md select-none flex-col px-5 pb-[max(env(safe-area-inset-bottom),1.25rem)] pt-[max(env(safe-area-inset-top),1rem)]">
      {children}
    </div>
  );
}

function Header({ view }: { view: PlayerView }) {
  return (
    <header className="flex items-center justify-between py-2">
      <div className="flex items-center gap-2 font-black">
        <span className="grid size-8 place-items-center rounded-lg bg-brand">
          <RepostIcon size={17} />
        </span>
        {GAME_TITLE}
      </div>
      <div className="flex items-center gap-2 text-sm">
        <span className="font-semibold">{view.me.name}</span>
        {view.phase !== 'lobby' && <span className="rounded-full bg-white/10 px-2.5 py-0.5 font-bold tabular-nums">{view.me.score}</span>}
      </div>
    </header>
  );
}

function Lobby({ view }: { view: PlayerView }) {
  const s = view.me.scrape;
  const note =
    s.status === 'ok'
      ? s.likesHidden
        ? 'Репосты найдены, а лайки скрыты. Чтобы играли и они, откройте «Понравившиеся» в настройках приватности TikTok.'
        : 'Нашли, ждём начала игры.'
      : s.status === 'queued' || s.status === 'running'
        ? 'Ищем ваши репосты и лайки, это до пары минут.'
        : s.status === 'captcha'
          ? 'TikTok показал капчу. Ведущий решит её на ноутбуке.'
          : 'Ваших постов в игре не будет, но угадывать можно. Откройте вкладки «Репосты» и «Понравившиеся» в настройках приватности TikTok, и ведущий повторит поиск.';
  return (
    <div className="m-auto w-full space-y-6 text-center">
      <Avatar name={view.me.name} size={88} />
      <div>
        <div className="text-2xl font-black">{view.me.name}</div>
        <div className="text-dim">@{view.me.nick}</div>
      </div>
      <ScrapeBadge info={s} />
      <p className="text-dim">{note}</p>
      <p className="text-sm text-dim">В комнате: {[view.me.name, ...view.others.map((o) => o.name)].join(', ')}</p>
    </div>
  );
}

function Round({ view, session }: { view: PlayerView; session: PlayerSession }) {
  const round = view.round!;
  const now = useServerNow(10);
  const [pending, setPending] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const voted = round.myVote ?? pending;
  const remaining = round.pausedRemaining ?? (round.deadline !== null ? Math.max(0, round.deadline - now) : round.timerMs);

  useEffect(() => {
    setPending(null);
    setErr(null);
  }, [round.index]);

  useEffect(() => {
    if (!round.result) return;
    if (round.result.correct || (round.mine && round.result.gain > 0)) navigator.vibrate?.([40, 60, 40]);
  }, [round.result, round.mine]);

  const vote = (targetId: string) => {
    if (voted || !round.voteOpen || round.pausedRemaining !== null) return;
    setPending(targetId);
    sfx.vote();
    navigator.vibrate?.(25);
    call('player:vote', { code: session.code, token: session.token, targetId, clientAt: serverNow() }).catch((e: Error) => {
      setPending(null);
      setErr(e.message);
    });
  };

  const others = view.others;
  const ownerName = round.result ? (others.find((o) => o.id === round.result!.ownerId)?.name ?? view.me.name) : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Верх: номер раунда и таймер */}
      <div className="flex items-center justify-between py-3 text-sm text-dim">
        <span>
          Раунд {round.index + 1} / {round.total}
        </span>
        {!round.result && (
          <span className="tabular-nums">
            {round.pausedRemaining !== null ? 'пауза' : round.voteOpen ? `${Math.ceil(remaining / 1000)} с` : 'смотрим…'}
          </span>
        )}
      </div>
      {!round.result && (
        <div className="h-1 overflow-hidden rounded-full bg-white/10">
          <div className="h-full bg-brand-2 transition-[width] duration-100" style={{ width: `${(remaining / round.timerMs) * 100}%` }} />
        </div>
      )}

      {/* Середина: статус */}
      <div className="my-auto py-6 text-center">
        {round.result ? (
          <Result round={round} ownerName={ownerName!} />
        ) : voted ? (
          <div className="pop-in space-y-2">
            <div className="text-2xl font-black">Голос принят</div>
            <div className="text-dim">Ждём остальных</div>
          </div>
        ) : (
          <div className="space-y-2">
            <div className="text-2xl font-black">{KIND_QUESTION[round.kind]}</div>
            <div className="text-dim">{round.voteOpen ? 'Смотрите на экран и жмите' : 'Голосование вот-вот откроется'}</div>
          </div>
        )}
        {err && <p className="mt-3 text-sm text-brand">{err}</p>}
      </div>

      {/* Низ: плашки под большой палец */}
      <div className="space-y-2.5">
        {round.mine && !round.result && <p className="text-center text-sm text-white/35">это твой — ткни кого-нибудь для вида</p>}
        {others.map((o) => {
          const chosen = voted === o.id;
          const isOwner = round.result?.ownerId === o.id;
          return (
            <button
              key={o.id}
              type="button"
              onClick={() => vote(o.id)}
              disabled={!!voted || !round.voteOpen || !!round.result}
              className={`flex w-full items-center gap-3 rounded-2xl px-4 py-4 text-left text-lg font-bold transition-all active:scale-[0.98] ${
                round.result
                  ? isOwner
                    ? 'bg-brand text-white'
                    : chosen
                      ? 'bg-white/15 text-white/70'
                      : 'bg-white/5 text-white/40'
                  : chosen
                    ? 'bg-brand text-white'
                    : voted
                      ? 'bg-white/5 text-white/35'
                      : round.voteOpen
                        ? 'bg-white/12 text-white'
                        : 'bg-white/8 text-white/50'
              }`}
            >
              <KindIcon kind={round.kind} size={20} />
              <span className="flex-1 truncate">{o.name}</span>
              {chosen && <span className="text-sm font-semibold opacity-80">ваш выбор</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Result({ round, ownerName }: { round: NonNullable<PlayerView['round']>; ownerName: string }) {
  const r = round.result!;
  if (round.mine)
    return (
      <div className="pop-in space-y-2">
        <div className="text-sm uppercase tracking-widest text-dim">{KIND_YOURS[round.kind]}</div>
        <div className="text-3xl font-black">
          Обманули {r.fooled} из {r.voters}
        </div>
        <div className="text-2xl font-bold text-brand-2">+{r.gain}</div>
      </div>
    );
  return (
    <div className="pop-in space-y-2">
      <div className="text-sm uppercase tracking-widest text-dim">
        {KIND_VERB[round.kind]} {ownerName}
      </div>
      {r.correct ? (
        <>
          <div className="text-4xl font-black">Верно</div>
          <div className="text-2xl font-bold text-brand-2">+{r.gain}</div>
        </>
      ) : (
        <div className="text-4xl font-black text-white/70">{round.myVote ? 'Мимо' : 'Не успели'}</div>
      )}
    </div>
  );
}

function Final({ view }: { view: PlayerView }) {
  return (
    <div className="m-auto w-full space-y-5 text-center">
      <div className="text-sm uppercase tracking-widest text-dim">ваше место</div>
      <div className="text-7xl font-black">{view.me.place}</div>
      <div className="text-xl">{view.me.score} очков</div>
      <p className="text-sm text-dim">Если ведущий начнёт ещё партию, вы останетесь в комнате.</p>
      <ol className="space-y-1 text-left">
        {view.standings.map((s) => (
          <li key={s.id} className={`flex gap-3 rounded-xl px-4 py-2 ${s.id === view.me.id ? 'bg-brand/20' : 'bg-white/5'}`}>
            <span className="w-6 text-dim">{s.place}</span>
            <span className="flex-1 font-semibold">{s.name}</span>
            <span className="tabular-nums">{s.score}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
