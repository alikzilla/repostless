// Доска (ТВ): лобби с QR → лента → подиум. Владельца текущего поста доска не знает до раскрытия.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { GAME_TITLE, KIND_QUESTION, KIND_VERB, plural, POSTS, type BoardView, type PublicPlayer } from '@rg/shared';
import { Feed, FeedSlide } from '../board/Feed';
import { Podium } from '../board/Podium';
import { ScrapeBadge } from '../board/ScrapeBadge';
import { call, socket, useAttach, useConnected, useServerNow, useView, useWakeLock } from '../net/socket';
import { Avatar, ConnectionBanner, KindIcon, QrCode, usePublicUrl } from '../ui/kit';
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

  if (!code) return <Center>Откройте доску из панели ведущего</Center>;
  if (error) return <Center>{error}</Center>;
  if (!view) return <Center>Подключаюсь…</Center>;

  return (
    <div className="fixed inset-0 overflow-hidden bg-black">
      <ConnectionBanner connected={connected} />
      {view.phase === 'lobby' && <Lobby view={view} />}
      {(view.phase === 'round' || view.phase === 'reveal') && view.round && <Game view={view} soundOn={soundOn} />}
      {view.phase === 'podium' && <Podium players={view.players} />}
      {!soundOn && (
        <button
          type="button"
          onClick={() => {
            unlockAudio();
            setSoundOn(true);
          }}
          className="fixed bottom-6 left-6 z-40 rounded-full bg-white px-5 py-3 font-bold text-black shadow-xl"
        >
          🔊 Нажмите, чтобы включить звук
        </button>
      )}
    </div>
  );
}

function Center({ children }: { children: React.ReactNode }) {
  return <div className="grid h-full place-items-center p-8 text-center text-2xl font-semibold text-dim">{children}</div>;
}

// ─── Лобби ─────────────────────────────────────────────────────────

function Lobby({ view }: { view: BoardView }) {
  const base = usePublicUrl();
  const joinUrl = `${base}/join?code=${view.code}`;
  return (
    <div className="grid h-full grid-cols-[minmax(0,5fr)_minmax(0,7fr)] gap-12 p-14">
      <div className="flex flex-col justify-center gap-8">
        <h1 className="text-7xl font-black tracking-tight">
          {GAME_TITLE.split(' ')[0]} <span className="text-brand">{GAME_TITLE.split(' ').slice(1).join(' ')}</span>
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
            <div className="font-mono text-6xl font-black tracking-[0.2em]">{view.code}</div>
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
                <Avatar name={p.name} size={56} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xl font-bold">{p.name}</div>
                  <div className="truncate text-sm text-dim">@{p.nick}</div>
                </div>
                <ScrapeBadge info={p.scrape} />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Игра ─────────────────────────────────────────────────────────

function Game({ view, soundOn }: { view: BoardView; soundOn: boolean }) {
  const round = view.round!;
  const byId = useMemo(() => new Map(view.players.map((p) => [p.id, p])), [view.players]);
  const owner = round.reveal ? byId.get(round.reveal.ownerId) : undefined;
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

  const render = useCallback(
    (active: boolean) => (
      <FeedSlide
        post={round.post}
        active={active}
        soundOn={soundOn}
        revealName={owner?.name ?? null}
        onPlaying={onPlaying}
        onError={setFailed}
      />
    ),
    [round.post, soundOn, owner?.name, onPlaying],
  );

  return (
    <div className="relative h-full">
      <Feed slideKey={`${round.index}:${round.post.id}`} render={render} />
      <LeftPanel view={view} byId={byId} />
      <RightPanel players={view.players} highlight={round.reveal?.gains} />
      {failed && !round.reveal && (
        <div className="absolute left-1/2 top-6 z-30 -translate-x-1/2 rounded-xl bg-brand px-4 py-2 font-semibold">
          Видео не играет ({failed}). Ведущий может пропустить его.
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
      <div className="absolute inset-0 grid place-items-center text-5xl font-black tabular-nums">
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
            <Avatar name={byId.get(reveal.ownerId)?.name ?? '?'} size={72} />
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold uppercase tracking-widest text-brand">
                <KindIcon kind={round.post.kind} size={16} /> {KIND_VERB[round.post.kind ?? 'repost']}
              </div>
              <div className="text-4xl font-black">{byId.get(reveal.ownerId)?.name}</div>
            </div>
          </div>
          <div className="text-xl">
            Обманул(а) <b>{reveal.fooled}</b> из {reveal.voters}
            {reveal.gains[reveal.ownerId] ? <span className="text-brand-2"> · +{reveal.gains[reveal.ownerId]}</span> : null}
          </div>
          <ul className="space-y-2">
            {reveal.votes.map((v) => {
              const right = v.targetId === reveal.ownerId;
              return (
                <li key={v.voterId} className="flex items-center gap-3 rounded-xl bg-white/8 px-3 py-2 text-lg">
                  <span className="font-semibold">{byId.get(v.voterId)?.name}</span>
                  <span className="text-dim">→</span>
                  <span className={right ? 'text-brand-2' : 'text-dim line-through'}>{byId.get(v.targetId)?.name}</span>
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

function RightPanel({ players, highlight }: { players: PublicPlayer[]; highlight?: Record<string, number> }) {
  const sorted = [...players].sort((a, b) => b.score - a.score);
  return (
    <div className="absolute inset-y-0 right-0 flex w-[calc(50%-28.125vh)] flex-col justify-center p-10">
      <div className="ml-auto w-full max-w-xs space-y-2">
        <div className="mb-3 text-lg font-semibold uppercase tracking-widest text-dim">Счёт</div>
        {sorted.map((p, i) => (
          <div key={p.id} className={`flex items-center gap-3 rounded-xl px-3 py-2 ${p.connected ? '' : 'opacity-40'}`}>
            <span className="w-5 text-right text-dim tabular-nums">{i + 1}</span>
            <Avatar name={p.name} size={34} />
            <span className="flex-1 truncate text-lg font-semibold">{p.name}</span>
            {highlight?.[p.id] ? <span className="pop-in text-sm font-bold text-brand-2">+{highlight[p.id]}</span> : null}
            <span className="w-16 text-right text-lg font-bold tabular-nums">{p.score}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
