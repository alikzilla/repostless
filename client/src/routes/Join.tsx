// Вход гостя по QR. Первый раз: имя и TikTok-ник, дальше карточка «Это вы?» в лобби.
// Телефон помнит подтверждённый профиль, и в следующий раз вход — одна кнопка.

import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { isRoomCode, normalizeNick } from '@repostless/shared';
import { call, store } from '../net/socket';
import { Avatar, Logo, Spinner } from '../ui/kit';
import { NickField, PROFILE_KEY, type SavedProfile } from '../ui/ProfileCard';
import { unlockAudio } from '../ui/sounds';

export interface PlayerSession {
  code: string;
  token: string;
  playerId: string;
}
export const PLAYER_KEY = 'rg:player';

export default function Join() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const saved = store.get<SavedProfile>(PROFILE_KEY);
  const codeFromLink = (params.get('code') ?? '').toUpperCase();
  const [code, setCode] = useState(codeFromLink);
  const [name, setName] = useState(saved?.name ?? '');
  const [nick, setNick] = useState(saved?.nick ?? '');
  // Подтверждённый профиль: предлагаем войти одной кнопкой, пока не попросят другой аккаунт.
  const [quick, setQuick] = useState(!!saved?.confirmed && !!saved.nick && !!saved.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const enter = async (p: { name: string; nick: string; confirmed: boolean }) => {
    unlockAudio();
    setBusy(true);
    setError(null);
    const room = code.trim().toUpperCase();
    try {
      const res = await call<{ playerId: string; token: string }, unknown>('player:join', { code: room, ...p });
      store.set(PLAYER_KEY, { code: room, ...res } satisfies PlayerSession);
      const keep = p.confirmed ? saved : null;
      store.set(PROFILE_KEY, { ...(keep ?? {}), name: p.name, nick: p.nick, confirmed: p.confirmed } satisfies SavedProfile);
      navigate('/play');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = normalizeNick(nick);
    // Тот же ник, что уже подтверждали на этом телефоне, — карточку не показываем снова.
    void enter({ name: name.trim(), nick: clean, confirmed: !!saved?.confirmed && saved.nick === clean });
  };

  const codeField = !codeFromLink && (
    <input
      className={`${FIELD} font-mono uppercase tracking-widest`}
      placeholder="Код комнаты"
      value={code}
      onChange={(e) => setCode(e.target.value.toUpperCase().slice(0, 4))}
      autoCapitalize="characters"
      autoComplete="off"
      required
    />
  );
  const errorNote = error && (
    <p className="rounded-xl bg-brand/15 px-4 py-3 font-semibold text-brand" role="alert">
      {error}
    </p>
  );

  return (
    <div className="mx-auto flex min-h-full max-w-md flex-col px-6 pb-[max(env(safe-area-inset-bottom),1.5rem)] pt-10">
      <h1 className="mb-8">
        <Logo size={28} />
      </h1>

      {quick && saved ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void enter({ name: saved.name, nick: saved.nick, confirmed: true });
          }}
          className="mt-auto space-y-3"
        >
          <div className="mb-5 flex items-center gap-4 rounded-3xl border border-line bg-panel p-5">
            <Avatar name={saved.name} src={saved.avatar || undefined} size={64} />
            <div className="min-w-0">
              <div className="truncate text-xl font-bold">{saved.name}</div>
              <div className="truncate text-dim">@{saved.nick}</div>
            </div>
          </div>
          {codeField}
          {errorNote}
          <button
            type="submit"
            disabled={busy || !isRoomCode(code.trim().toUpperCase())}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-brand py-4 text-lg font-bold disabled:opacity-60"
          >
            {busy && <Spinner />} Войти как {saved.name}
          </button>
          <button type="button" onClick={() => setQuick(false)} className="w-full py-3 text-dim">
            Другой аккаунт
          </button>
        </form>
      ) : (
        <>
          <p className="mb-8 text-dim">
            Введите имя и свой ник в TikTok, а потом проверьте, что нашёлся ваш профиль. Вкладки «Репосты» и «Понравившиеся» в профиле должны быть открыты.
          </p>
          <form onSubmit={submit} className="mt-auto space-y-3">
            {codeField}
            <input className={FIELD} placeholder="Имя" value={name} onChange={(e) => setName(e.target.value)} maxLength={24} required />
            <NickField value={nick} onChange={setNick} />
            {errorNote}
            <button type="submit" disabled={busy} className="flex w-full items-center justify-center gap-2 rounded-xl bg-brand py-4 text-lg font-bold disabled:opacity-60">
              {busy && <Spinner />} Дальше
            </button>
          </form>
        </>
      )}
      <p className="mt-5 text-center text-xs leading-relaxed text-dim">
        Игроки комнаты увидят ваши открытые репосты и лайки.{' '}
        <Link to="/privacy" target="_blank" className="whitespace-nowrap underline underline-offset-4">
          Данные и условия
        </Link>
      </p>
    </div>
  );
}

const FIELD = 'w-full rounded-xl border border-line bg-panel px-4 py-3.5 text-lg outline-none focus:border-brand';
