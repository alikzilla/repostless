// Карточка «Это вы?»: гость видит своё имя и аватар из профиля и подтверждает ник.
// Вход через сам TikTok недоступен (нет приложения у разработчиков), а опечатку
// в нике так видно сразу, а не когда в игре не оказалось его постов.

import { useState } from 'react';
import { normalizeNick, type PlayerView } from '@rg/shared';
import { call, store } from '../net/socket';
import { Avatar, Spinner } from './kit';

export const PROFILE_KEY = 'rg:profile';

/** Что телефон помнит о госте между вечерами. */
export interface SavedProfile {
  name: string;
  nick: string;
  avatar?: string;
  confirmed?: boolean;
}

interface Session {
  code: string;
  token: string;
}

export function ProfileCard({ view, session }: { view: PlayerView; session: Session }) {
  const { me } = view;
  const [editing, setEditing] = useState(false);
  const [nick, setNick] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const notFound = me.scrape.status === 'not_found';
  const searching = !me.profile && (me.scrape.status === 'queued' || me.scrape.status === 'running');

  const run = async (event: 'player:confirm' | 'player:changeNick', extra: Record<string, unknown> = {}) => {
    setBusy(true);
    setError(null);
    try {
      await call(event, { code: session.code, token: session.token, ...extra });
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    if (!(await run('player:confirm'))) return;
    store.set(PROFILE_KEY, { name: me.name, nick: me.nick, avatar: me.profile?.avatar ?? '', confirmed: true } satisfies SavedProfile);
  };

  const changeNick = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = normalizeNick(nick);
    if (!(await run('player:changeNick', { nick: clean }))) return;
    store.set(PROFILE_KEY, { name: me.name, nick: clean, confirmed: false } satisfies SavedProfile);
    setEditing(false);
    setNick('');
  };

  if (editing || notFound)
    return (
      <form onSubmit={changeNick} className="m-auto w-full space-y-4 text-center">
        {notFound && !editing ? (
          <>
            <h2 className="font-display text-2xl font-extrabold">Такого ника нет</h2>
            <p className="text-dim">
              Профиль <span className="font-semibold text-white">@{me.nick}</span> не нашёлся. Проверьте ник и введите заново.
            </p>
          </>
        ) : (
          <h2 className="font-display text-2xl font-extrabold">Ваш ник</h2>
        )}
        <NickField value={nick} onChange={setNick} autoFocus />
        {error && <ErrorNote text={error} />}
        <button type="submit" disabled={busy || !normalizeNick(nick)} className="flex w-full items-center justify-center gap-2 rounded-2xl bg-brand py-4 text-lg font-bold disabled:opacity-50">
          {busy && <Spinner />} Готово
        </button>
        {editing && (
          <button type="button" onClick={() => setEditing(false)} className="w-full py-2 text-dim">
            Отмена
          </button>
        )}
      </form>
    );

  if (searching || !me.profile)
    return (
      <div className="m-auto w-full space-y-5 text-center" aria-live="polite">
        <div className="mx-auto grid size-24 place-items-center rounded-full bg-white/5">
          <Spinner size={28} />
        </div>
        <div>
          <div className="font-display text-xl font-extrabold">{me.scrape.status === 'queued' ? 'Ждём ведущего: он соберёт репосты' : 'Ищем ваш профиль…'}</div>
          <div className="mt-1 text-dim">@{me.nick}</div>
        </div>
        <button type="button" onClick={() => setEditing(true)} className="text-sm text-dim underline underline-offset-4">
          Ошибся в нике
        </button>
      </div>
    );

  return (
    <div className="m-auto w-full space-y-6 text-center">
      <h2 className="font-display text-2xl font-extrabold">Это вы?</h2>
      <div className="mx-auto w-full rounded-3xl border border-line bg-panel px-6 py-7">
        <div className="mx-auto w-fit">
          <Avatar name={me.profile.nickname || me.name} src={me.profile.avatar || undefined} size={96} />
        </div>
        <div className="mt-4 text-xl font-bold">{me.profile.nickname || me.nick}</div>
        <div className="text-dim">@{me.nick}</div>
      </div>
      {error && <ErrorNote text={error} />}
      <div className="space-y-3">
        <button type="button" disabled={busy} onClick={() => void confirm()} className="flex w-full items-center justify-center gap-2 rounded-2xl bg-brand py-4 text-lg font-bold disabled:opacity-60">
          {busy && <Spinner />} Да, это я
        </button>
        <button type="button" disabled={busy} onClick={() => setEditing(true)} className="w-full rounded-2xl bg-white/10 py-4 text-lg font-bold">
          Нет, исправить
        </button>
      </div>
    </div>
  );
}

export function NickField({ value, onChange, autoFocus = false }: { value: string; onChange: (v: string) => void; autoFocus?: boolean }) {
  return (
    <div className="relative">
      <span className="absolute left-4 top-1/2 -translate-y-1/2 text-lg text-dim">@</span>
      <input
        className="w-full rounded-xl border border-line bg-panel py-3.5 pl-9 pr-4 text-lg outline-none focus:border-brand"
        placeholder="ник в TikTok"
        value={value.replace(/^@/, '')}
        onChange={(e) => onChange(e.target.value)}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        autoFocus={autoFocus}
        required
      />
    </div>
  );
}

function ErrorNote({ text }: { text: string }) {
  return (
    <p className="rounded-xl bg-brand/15 px-4 py-3 font-semibold text-brand" role="alert">
      {text}
    </p>
  );
}
