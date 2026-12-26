// Телефон игрока: плашки «🔁 Имя» прижаты к низу экрана, под большой палец.
// Экран владельца поста выглядит так же, отличается только бледная строка-подсказка.

import { useCallback, useEffect, useRef, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { KIND_QUESTION, KIND_YOURS, ownersPhrase, type PlayerView } from '@rg/shared';
import { FeedSlide } from '../board/Feed';
import { useVoteReaction } from '../net/reaction';
import { ScrapeBadge } from '../board/ScrapeBadge';
import { call, socket, store, useAttach, useConnected, useServerNow, useView, useWakeLock } from '../net/socket';
import { Avatar, ConnectionBanner, KindIcon, Logo } from '../ui/kit';
import { sfx, unlockAudio } from '../ui/sounds';
import { ProfileCard } from '../ui/ProfileCard';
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
      {view.phase === 'lobby' && <Lobby view={view} session={session} />}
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
      <Logo size={17} />
      <div className="flex items-center gap-2 text-sm">
        <span className="font-semibold">{view.me.name}</span>
        {view.phase !== 'lobby' && <span className="rounded-full bg-white/10 px-2.5 py-0.5 font-bold tabular-nums">{view.me.score}</span>}
      </div>
    </header>
  );
}

function Lobby({ view, session }: { view: PlayerView; session: PlayerSession }) {
  const s = view.me.scrape;
  const searching = s.status === 'queued' || s.status === 'running';
  // Карточка «Это вы?», пока ник не подтверждён. Если поиск кончился без профиля
  // (капча, ошибка), подтверждать нечего — не держим человека на карточке.
  if (!view.me.confirmed && (view.me.profile || searching || s.status === 'not_found'))
    return <ProfileCard view={view} session={session} />;
  const note =
    s.status === 'ok'
      ? s.repostsNeedLogin
        ? 'Нашли лайки, ждём начала игры. Репосты добавятся, когда ведущий войдёт в TikTok и повторит сбор.'
        : s.likesHidden
          ? 'Репосты найдены, а лайки скрыты. Чтобы играли и они, откройте «Понравившиеся» в настройках приватности TikTok.'
          : 'Нашли, ждём начала игры.'
      : s.status === 'queued'
        ? 'Ждём, когда ведущий соберёт репосты.'
        : s.status === 'running'
        ? 'Ищем ваши репосты и лайки, это около минуты.'
        : s.status === 'captcha'
          ? 'TikTok показал капчу. Ведущий решит её и повторит сбор.'
          : s.status === 'login'
            ? 'Репосты пока не видны: ведущий войдёт в TikTok и повторит сбор.'
            : 'Ваших постов в игре не будет, но угадывать можно. Откройте вкладки «Репосты» и «Понравившиеся» в настройках приватности TikTok, и ведущий повторит поиск.';
  return (
    <div className="m-auto w-full space-y-6 text-center">
      <div className="mx-auto w-fit">
        <Avatar name={view.me.name} src={view.me.profile?.avatar || undefined} size={88} />
      </div>
      <div>
        <div className="text-2xl font-display font-extrabold">{view.me.name}</div>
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
  const reaction = useVoteReaction(round.voteOpen && round.pausedRemaining === null && !voted && !round.result, round.index);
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
    call('player:vote', { code: session.code, token: session.token, targetId, reactionMs: reaction() }).catch((e: Error) => {
      setPending(null);
      setErr(e.message);
    });
  };

  const others = view.others;
  const compact = !!round.post;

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

      {/* Онлайн: пост прямо на телефоне, общий экран не нужен */}
      {round.post && <PhonePost view={view} round={round} />}

      {/* Середина: статус */}
      <div className={compact ? 'py-3 text-center' : 'my-auto py-6 text-center'}>
        {round.result ? (
          <Result round={round} compact={compact} />
        ) : voted ? (
          <div className="pop-in space-y-1">
            <div className={`${compact ? 'text-lg' : 'text-2xl'} font-display font-extrabold`}>Голос принят</div>
            <div className="text-dim">Ждём остальных</div>
          </div>
        ) : (
          <div className="space-y-1">
            <div className={`${compact ? 'text-lg' : 'text-2xl'} font-display font-extrabold`}>{KIND_QUESTION[round.kind]}</div>
            {!compact && <div className="text-dim">{round.voteOpen ? 'Смотрите на экран и жмите' : 'Голосование вот-вот откроется'}</div>}
          </div>
        )}
        {err && <p className="mt-3 text-sm text-brand">{err}</p>}
      </div>

      {/* Низ: плашки под большой палец */}
      <div className={compact ? 'grid grid-cols-2 gap-2' : 'space-y-2.5'}>
        {round.mine && !round.result && (
          <p className={`text-center text-sm text-white/35 ${compact ? 'col-span-2' : ''}`}>это твой — ткни кого-нибудь для вида</p>
        )}
        {others.map((o) => {
          const chosen = voted === o.id;
          const isOwner = !!round.result?.owners.some((w) => w.id === o.id);
          return (
            <button
              key={o.id}
              type="button"
              onClick={() => vote(o.id)}
              disabled={!!voted || !round.voteOpen || !!round.result}
              className={`flex w-full items-center gap-3 rounded-2xl text-left font-bold transition-all active:scale-[0.98] ${compact ? 'px-3 py-3 text-base' : 'px-4 py-4 text-lg'} ${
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
              {chosen && !compact && <span className="text-sm font-semibold opacity-80">ваш выбор</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Пост на телефоне игрока: тот же слайд, что на доске, только поменьше. */
function PhonePost({ view, round }: { view: PlayerView; round: NonNullable<PlayerView['round']> }) {
  const post = round.post!;
  const [soundOn, setSoundOn] = useState(false);
  const reported = useRef<number | null>(null);
  const onPlaying = useCallback(() => {
    if (reported.current === round.index) return;
    reported.current = round.index;
    // Пост заиграл: можно открывать голосование, как по сигналу доски.
    socket.emit('board:playing', { code: view.code, index: round.index });
  }, [round.index, view.code]);
  const onVideoLeft = useCallback(
    (leftMs: number) => socket.emit('board:videoLeft', { code: view.code, postId: post.id, leftMs }),
    [post.id, view.code],
  );
  const label = round.result ? ownersPhrase(round.result.owners) : null;
  return (
    <div className="relative mt-3 min-h-[38dvh] flex-1 overflow-hidden rounded-2xl bg-black">
      <FeedSlide key={`${round.index}:${post.id}`} post={post} active soundOn={soundOn} revealLabel={label} onPlaying={onPlaying} onError={() => {}} onVideoLeft={onVideoLeft} />
      {!soundOn && (
        <button
          type="button"
          onClick={() => {
            unlockAudio();
            setSoundOn(true);
          }}
          className="absolute left-3 top-3 z-10 rounded-full bg-white/90 px-3 py-1.5 text-sm font-bold text-black"
        >
          🔊 Звук
        </button>
      )}
    </div>
  );
}

function Result({ round, compact }: { round: NonNullable<PlayerView['round']>; compact: boolean }) {
  const r = round.result!;
  const big = compact ? 'text-2xl' : 'text-4xl';
  if (round.mine)
    return (
      <div className="pop-in space-y-1">
        <div className="text-sm uppercase tracking-widest text-dim">
          {KIND_YOURS[round.kind]}
          {r.owners.length > 1 && `, и не только ваш: ${ownersPhrase(r.owners)}`}
        </div>
        <div className={`${compact ? 'text-2xl' : 'text-3xl'} font-display font-extrabold`}>
          Обманули {r.fooled} из {r.voters}
        </div>
        <div className="text-2xl font-bold text-brand-2">+{r.gain}</div>
      </div>
    );
  return (
    <div className="pop-in space-y-1">
      <div className="text-sm uppercase tracking-widest text-dim">{ownersPhrase(r.owners)}</div>
      {r.correct ? (
        <>
          <div className={`${big} font-display font-extrabold`}>Верно</div>
          <div className="text-2xl font-bold text-brand-2">+{r.gain}</div>
        </>
      ) : (
        <div className={`${big} font-display font-extrabold text-white/70`}>{round.myVote ? 'Мимо' : 'Не успели'}</div>
      )}
    </div>
  );
}

function Final({ view }: { view: PlayerView }) {
  return (
    <div className="m-auto w-full space-y-5 text-center">
      <div className="text-sm uppercase tracking-widest text-dim">ваше место</div>
      <div className="text-7xl font-display font-extrabold">{view.me.place}</div>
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
