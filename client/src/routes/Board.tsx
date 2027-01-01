// Доска (ТВ): лобби с QR → лента → подиум. Владельца текущего поста доска не знает до раскрытия.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { isRoomCode, KIND_QUESTION, ownersPhrase, plural, POSTS, type BoardView, type HostAction, type PublicPlayer } from '@repostless/shared';
import { Controls } from '../board/Controls';
import { Feed, FeedSlide } from '../board/Feed';
import { Podium } from '../board/Podium';
import { CollectProgress, progressRows, ScrapeBadge } from '../board/ScrapeBadge';
import { HOST_KEY, useGameKeys, type HostSession } from '../host/keys';
import { call, socket, store, useAttach, useConnected, useServerNow, useView, useWakeLock } from '../net/socket';
import { Avatar, ConnectionBanner, KindIcon, Logo, QrCode } from '../ui/kit';
import { sfx, unlockAudio } from '../ui/sounds';

export default function Board() {
  const [params] = useSearchParams();
  const code = (params.get('code') ?? '').toUpperCase();
  const view = useView<BoardView>();
  const connected = useConnected();
  const [error, setError] = useState<string | null>(null);
  const [soundOn, setSoundOn] = useState(false);
  useWakeLock();

  const attach = useCallback(() => call('board:attach', { code }), [code]);
  useAttach(code ? attach : null, (e) => setError(e.message));

  // Доску открыли в браузере ведущего: ключ комнаты здесь есть, можно управлять прямо отсюда.
  const host = store.get<HostSession>(HOST_KEY);
  const hostToken = host?.code === code ? host.hostToken : null;
  const [actError, setActError] = useState<string | null>(null);
  const enableSound = useCallback(() => {
    unlockAudio();
    setSoundOn(true);
  }, []);
  const act = useCallback(
    (action: HostAction) => {
      // Нажатие клавиши разрешает браузеру звук, отдельная кнопка уже не нужна.
      enableSound();
      setActError(null);
      call('host:action', { code, hostToken, action }).catch((e: Error) => setActError(e.message));
    },
    [code, hostToken, enableSound],
  );
  useGameKeys(view?.phase, hostToken ? act : null);
  useKeepKeyboard(!!hostToken);

  if (!code) return <CodeEntry />;
  if (error) return <Center>{error}</Center>;
  if (!view) return <Center>Подключаюсь…</Center>;

  return (
    <div className="fixed inset-0 overflow-hidden bg-black">
      <ConnectionBanner connected={connected} />
      {view.phase === 'lobby' && <Lobby view={view} />}
      {(view.phase === 'round' || view.phase === 'reveal') && view.round && <Game view={view} soundOn={soundOn} canSkip={!!hostToken} />}
      {(view.phase === 'round' || view.phase === 'reveal') && view.round && hostToken && <Controls view={view} act={act} error={actError} />}
      {view.phase === 'podium' && <Podium players={view.players} />}
      {!soundOn && (
        <button
          type="button"
          onClick={enableSound}
          className="fixed bottom-6 left-6 z-40 rounded-full bg-white px-5 py-3 font-bold text-black shadow-xl"
        >
          🔊 Нажмите, чтобы включить звук
        </button>
      )}
    </div>
  );
}

/** Клик по видео уводит клавиатуру в плеер TikTok: возвращаем её доске. */
function useKeepKeyboard(on: boolean) {
  useEffect(() => {
    if (!on) return;
    const back = () =>
      window.setTimeout(() => {
        if (document.activeElement instanceof HTMLIFrameElement) {
          document.activeElement.blur();
          window.focus();
        }
      });
    window.addEventListener('blur', back);
    return () => window.removeEventListener('blur', back);
  }, [on]);
}

function Center({ children }: { children: React.ReactNode }) {
  return <div className="grid h-full place-items-center p-8 text-center text-2xl font-semibold text-dim">{children}</div>;
}

// ─── Лобби ─────────────────────────────────────────────────────────

function Lobby({ view }: { view: BoardView }) {
  const base = window.location.origin;
  const joinUrl = `${base}/join?code=${view.code}`;
  return (
    <div className="grid h-full grid-cols-[minmax(0,5fr)_minmax(0,7fr)] gap-12 p-14">
      <div className="flex flex-col justify-center gap-8">
        <h1>
          <Logo size={50} />
        </h1>
        <p className="max-w-md text-xl text-dim">
          Наведите камеру на код, введите имя и свой TikTok-ник. Репосты и лайки подтянутся сами, пока все собираются.
        </p>
        <div className="flex items-center gap-8">
          <div className="rounded-3xl bg-white p-3">
            <QrCode value={joinUrl} size={260} />
          </div>
          <div className="space-y-2">
            <div className="text-sm uppercase tracking-widest text-dim">Код комнаты</div>
            <div className="text-6xl font-display font-extrabold tracking-[0.2em]">{view.code}</div>
            <div className="text-sm text-dim">{joinUrl.replace(/^https?:\/\//, '')}</div>
          </div>
        </div>
      </div>
      <div className="flex flex-col justify-center">
        <div className="mb-5 flex items-baseline justify-between">
          <h2 className="text-3xl font-bold">
            Игроки · {view.players.length}
            {view.gameNo > 1 && <span className="ml-3 text-xl font-semibold text-brand-2">партия {view.gameNo}</span>}
          </h2>
          {view.poolPreview > 0 && <span className="text-lg text-dim">в игре будет {plural(view.poolPreview, POSTS)}</span>}
        </div>
        {view.players.length === 0 ? (
          <div className="rounded-3xl border-2 border-dashed border-line p-12 text-center text-xl text-dim">Ждём первых игроков…</div>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            {view.players.map((p) => (
              <div key={p.id} className="float-up flex items-center gap-4 rounded-2xl bg-panel p-4">
                <Avatar name={p.name} src={p.avatar ?? undefined} size={56} />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="truncate text-xl font-bold">
                    {p.name} <span className="text-sm font-normal text-dim">@{p.nick}</span>
                  </div>
                  {progressRows(p.scrape).length ? <CollectProgress info={p.scrape} className="max-w-72" /> : <ScrapeBadge info={p.scrape} />}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Игра ─────────────────────────────────────────────────────────

function Game({ view, soundOn, canSkip }: { view: BoardView; soundOn: boolean; canSkip: boolean }) {
  const round = view.round!;
  const byId = useMemo(() => new Map(view.players.map((p) => [p.id, p])), [view.players]);
  const revealLabel = round.reveal ? ownersPhrase(round.reveal.owners) : null;
  const reportedFor = useRef<number | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => setFailed(null), [round.index]);
  useEffect(() => {
    sfx.swipe();
  }, [round.index]);
  useEffect(() => {
    if (round.reveal) sfx.reveal();
  }, [round.reveal]);

  const onPlaying = useCallback(() => {
    if (reportedFor.current === round.index) return;
    reportedFor.current = round.index;
    socket.emit('board:playing', { code: view.code, index: round.index });
  }, [round.index, view.code]);

  const onVideoLeft = useCallback(
    (leftMs: number) => socket.emit('board:videoLeft', { code: view.code, postId: round.post.id, leftMs }),
    [round.post.id, view.code],
  );

  const render = useCallback(
    (active: boolean) => (
      <FeedSlide
        post={round.post}
        active={active}
        soundOn={soundOn}
        revealLabel={revealLabel}
        onPlaying={onPlaying}
        onError={setFailed}
        onVideoLeft={onVideoLeft}
      />
    ),
    [round.post, soundOn, revealLabel, onPlaying, onVideoLeft],
  );

  return (
    <div className="relative h-full">
      <Feed slideKey={`${round.index}:${round.post.id}`} render={render} />
      <LeftPanel view={view} byId={byId} />
      <RightPanel players={view.players} highlight={round.reveal?.gains} />
      {failed && !round.reveal && (
        <div className="absolute left-1/2 top-6 z-30 -translate-x-1/2 rounded-xl bg-brand px-4 py-2 font-semibold">
          Видео не играет ({failed}). {canSkip ? 'Нажмите S, чтобы пропустить.' : 'Ведущий может пропустить его.'}
        </div>
      )}
    </div>
  );
}

function TimerRing({ round }: { round: NonNullable<BoardView['round']> }) {
  const now = useServerNow(20);
  const remaining =
    round.pausedRemaining ?? (round.deadline !== null ? Math.max(0, round.deadline - now) : round.timerMs);
  const frac = remaining / round.timerMs;
  const secs = Math.ceil(remaining / 1000);
  const lastTick = useRef<number | null>(null);
  useEffect(() => {
    if (round.voteOpen && round.pausedRemaining === null && secs <= 5 && secs > 0 && lastTick.current !== secs) {
      lastTick.current = secs;
      sfx.tick();
    }
  }, [secs, round.voteOpen, round.pausedRemaining]);
  const r = 54;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative size-36">
      <svg viewBox="0 0 120 120" className="size-full -rotate-90">
        <circle cx="60" cy="60" r={r} stroke="rgba(255,255,255,.15)" strokeWidth="8" fill="none" />
        <circle
          cx="60"
          cy="60"
          r={r}
          stroke={secs <= 5 ? 'var(--color-brand)' : 'var(--color-brand-2)'}
          strokeWidth="8"
          fill="none"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - frac)}
        />
      </svg>
      <div className="absolute inset-0 grid place-items-center text-5xl font-display font-extrabold tabular-nums">
        {round.pausedRemaining !== null ? '⏸' : round.voteOpen ? secs : '…'}
      </div>
    </div>
  );
}

function LeftPanel({ view, byId }: { view: BoardView; byId: Map<string, PublicPlayer> }) {
  const round = view.round!;
  const reveal = round.reveal;
  return (
    <div className="absolute inset-y-0 left-0 flex w-[calc(50%-28.125vh)] flex-col justify-center gap-8 p-10">
      <div className="text-lg font-semibold uppercase tracking-widest text-dim">
        Раунд {round.index + 1} / {round.total}
      </div>
      {!reveal ? (
        <>
          <TimerRing round={round} />
          <div>
            <div className="mb-3 flex gap-2">
              {Array.from({ length: round.eligible }, (_, i) => (
                <span key={i} className={`size-5 rounded-full transition-colors ${i < round.voted ? 'bg-brand-2' : 'bg-white/20'}`} />
              ))}
            </div>
            <div className="text-2xl font-bold">
              {round.voted} из {round.eligible} ответили
            </div>
            <div className="mt-1 text-dim">{round.voteOpen ? `${KIND_QUESTION[round.post.kind ?? 'repost']} Голосуйте с телефонов` : 'Сейчас откроется голосование'}</div>
          </div>
        </>
      ) : (
        <div className="float-up space-y-5">
          <div className="flex items-center gap-4">
            <div className="flex -space-x-4">
              {reveal.owners.map((o) => (
                <Avatar key={o.id} name={o.name} src={byId.get(o.id)?.avatar ?? undefined} size={72} />
              ))}
            </div>
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold uppercase tracking-widest text-brand">
                <KindIcon kind={round.post.kind} size={16} /> {reveal.owners.length > 1 ? 'общий пост' : 'чей пост'}
              </div>
              <div className="text-3xl font-display font-extrabold">{ownersPhrase(reveal.owners)}</div>
            </div>
          </div>
          <div className="text-xl">
            {reveal.owners.length > 1 ? 'Обманули' : 'Обманул(а)'} <b>{reveal.fooled}</b> из {reveal.voters}
            {reveal.gains[reveal.owners[0]!.id] ? (
              <span className="text-brand-2">
                {' '}
                · +{reveal.gains[reveal.owners[0]!.id]}
                {reveal.owners.length > 1 ? ' каждому' : ''}
              </span>
            ) : null}
          </div>
          <ul className="space-y-2">
            {reveal.votes.map((v) => {
              const right = reveal.owners.some((o) => o.id === v.targetId);
              return (
                <li key={v.voterId} className="flex items-center gap-3 rounded-xl bg-white/8 px-3 py-2 text-lg">
                  <VoteName player={byId.get(v.voterId)} className="font-semibold" />
                  <span className="text-dim">→</span>
                  <VoteName target player={byId.get(v.targetId)} className={right ? 'text-brand-2' : 'text-dim line-through'} />
                  <span className="ml-auto font-bold tabular-nums">{right ? `+${reveal.gains[v.voterId] ?? 0}` : '0'}</span>
                </li>
              );
            })}
            {reveal.votes.length === 0 && <li className="text-dim">Никто не успел ответить</li>}
          </ul>
        </div>
      )}
    </div>
  );
}

function VoteName({ player, className, target = false }: { player: PublicPlayer | undefined; className: string; target?: boolean }) {
  if (!player) return null;
  return (
    <span className={`flex items-center gap-2 ${target ? 'max-w-[42%] shrink-0' : 'min-w-0'}`}>
      <Avatar name={player.name} src={player.avatar ?? undefined} size={28} />
      <span className={`truncate ${className}`}>{player.name}</span>
    </span>
  );
}

function RightPanel({ players, highlight }: { players: PublicPlayer[]; highlight?: Record<string, number> }) {
  const sorted = [...players].sort((a, b) => b.score - a.score);
  return (
    <div className="absolute inset-y-0 right-0 flex w-[calc(50%-28.125vh)] flex-col justify-center p-10">
      <div className="ml-auto w-full max-w-xs space-y-2">
        <div className="mb-3 text-lg font-semibold uppercase tracking-widest text-dim">Счёт</div>
        {sorted.map((p, i) => (
          <div key={p.id} className={`flex items-center gap-3 rounded-xl px-3 py-2 ${p.connected ? '' : 'opacity-40'}`}>
            <span className="w-5 text-right text-dim tabular-nums">{i + 1}</span>
            <Avatar name={p.name} src={p.avatar ?? undefined} size={34} />
            <span className="flex-1 truncate text-lg font-semibold">{p.name}</span>
            {highlight?.[p.id] ? <span className="pop-in text-sm font-bold text-brand-2">+{highlight[p.id]}</span> : null}
            <span className="w-16 text-right text-lg font-bold tabular-nums">{p.score}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Доска без кода: телевизор открыли с главной — спрашиваем код комнаты. */
function CodeEntry() {
  const navigate = useNavigate();
  const [code, setCode] = useState('');
  const ok = isRoomCode(code);
  return (
    <div className="grid h-full place-items-center bg-ink p-8">
      <form
        className="w-full max-w-md space-y-6 text-center"
        onSubmit={(e) => {
          e.preventDefault();
          if (ok) navigate(`/board?code=${code}`);
        }}
      >
        <Logo size={28} />
        <h1 className="font-display text-3xl font-extrabold">Общий экран</h1>
        <p className="text-white/70">Введите код комнаты: он крупно написан на пульте ведущего.</p>
        <input
          aria-label="Код комнаты"
          className="w-full rounded-2xl border border-line bg-panel px-4 py-4 text-center font-display text-4xl font-extrabold uppercase tracking-[0.3em] outline-none focus:border-brand"
          placeholder="ABCD"
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4))}
          autoCapitalize="characters"
          autoComplete="off"
          autoFocus
        />
        <button type="submit" disabled={!ok} className="w-full rounded-2xl bg-brand py-4 text-xl font-bold disabled:opacity-40">
          Открыть
        </button>
      </form>
    </div>
  );
}
