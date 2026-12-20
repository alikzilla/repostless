// Вход гостя по QR: имя и TikTok-ник, больше ничего.

import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { GAME_TITLE, normalizeNick } from '@rg/shared';
import { call, store } from '../net/socket';
import { RepostIcon, Spinner } from '../ui/kit';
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
  const saved = store.get<{ name: string; nick: string }>('rg:profile');
  const [code, setCode] = useState((params.get('code') ?? '').toUpperCase());
  const [name, setName] = useState(saved?.name ?? '');
  const [nick, setNick] = useState(saved?.nick ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    unlockAudio();
    setBusy(true);
    setError(null);
    try {
      const res = await call<{ playerId: string; token: string }, unknown>('player:join', {
        code: code.trim().toUpperCase(),
        name: name.trim(),
        nick: normalizeNick(nick),
      });
      store.set(PLAYER_KEY, { code: code.trim().toUpperCase(), ...res } satisfies PlayerSession);
      store.set('rg:profile', { name: name.trim(), nick: normalizeNick(nick) });
      navigate('/play');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const field = 'w-full rounded-xl border border-line bg-panel px-4 py-3.5 text-lg outline-none focus:border-brand';
  return (
    <div className="mx-auto flex min-h-full max-w-md flex-col px-6 pb-[max(env(safe-area-inset-bottom),1.5rem)] pt-10">
      <div className="mb-8 flex items-center gap-3">
        <span className="grid size-11 place-items-center rounded-xl bg-brand">
          <RepostIcon size={24} />
        </span>
        <h1 className="text-3xl font-black">{GAME_TITLE}</h1>
      </div>
      <p className="mb-8 text-dim">
        Введите имя и свой ник в TikTok. Игра сама найдёт ваши репосты и лайки. Вкладки «Репосты» и «Понравившиеся» в профиле должны быть открыты.
      </p>
      <form onSubmit={submit} className="mt-auto space-y-3">
        {!params.get('code') && (
          <input
            className={`${field} font-mono uppercase tracking-widest`}
            placeholder="Код комнаты"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            autoCapitalize="characters"
            required
          />
        )}
        <input className={field} placeholder="Имя" value={name} onChange={(e) => setName(e.target.value)} maxLength={24} required />
        <div className="relative">
          <span className="absolute left-4 top-1/2 -translate-y-1/2 text-lg text-dim">@</span>
          <input
            className={`${field} pl-9`}
            placeholder="ник в TikTok"
            value={nick.replace(/^@/, '')}
            onChange={(e) => setNick(e.target.value)}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            required
          />
        </div>
        {error && (
          <p className="rounded-xl bg-brand/15 px-4 py-3 font-semibold text-brand" role="alert">
            {error}
          </p>
        )}
        <button type="submit" disabled={busy} className="flex w-full items-center justify-center gap-2 rounded-xl bg-brand py-4 text-lg font-bold disabled:opacity-60">
          {busy && <Spinner />} Войти
        </button>
      </form>
    </div>
  );
}
