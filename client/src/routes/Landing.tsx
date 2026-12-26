// Главная: как в Свояке — знак, название и столбик крупных карточек «кто ты сегодня».
// Карточки — тот же язык, что на пульте: бумажные карты на тёмном столе.

import { Link } from 'react-router-dom';
import { GAME_TITLE } from '@repostless/shared';
import { FOCUS } from '../host/parts';
import { LogoMark } from '../ui/kit';

const ROLES = [
  { to: '/host', title: 'Я ведущий', hint: 'с компьютера, в браузере Chrome', lead: true },
  { to: '/join', title: 'Я играю', hint: 'войти по коду комнаты', lead: false },
  { to: '/board', title: 'Общий экран', hint: 'лента для телевизора', lead: false },
] as const;

const RULES = [
  'На экране крутится репост или лайк одного из вас.',
  'Угадайте с телефона, чей он: быстрый верный ответ приносит больше очков.',
  'Владелец поста блефует и получает очки за каждого, кого обманул.',
  'В конце подиум, и можно сразу сыграть ещё раз на других постах.',
];

export default function Landing() {
  return (
    <div className="grid min-h-full place-items-center bg-ink">
      <div className="flex w-full max-w-md flex-col gap-10 px-6 py-12">
        <header className="space-y-4 text-center">
          <h1 className="flex items-center justify-center gap-[0.3em] font-display text-[clamp(2.1rem,10vw,3.25rem)] font-extrabold leading-none tracking-tight">
            <LogoMark size={0} className="h-[1.1em] w-auto shrink-0 text-brand" />
            {GAME_TITLE}
          </h1>
          <p className="text-lg leading-snug text-white/70">Угадайте, кто из друзей репостнул это видео</p>
        </header>

        <nav aria-label="Кто вы сегодня" className="grid gap-3.5">
          {ROLES.map((r) => (
            <Link
              key={r.to}
              to={r.to}
              className={`group block rounded-2xl px-5 py-4 text-center shadow-[0_10px_30px_-12px_rgba(0,0,0,0.9)] transition-transform hover:-translate-y-0.5 motion-reduce:transition-none ${FOCUS} ${
                r.lead ? 'card-back text-white' : 'bg-paper text-ink'
              }`}
            >
              <span className="block font-display text-2xl font-extrabold">{r.title}</span>
              <span className={`block text-sm font-medium ${r.lead ? 'text-white/85' : 'text-ink/60'}`}>{r.hint}</span>
            </Link>
          ))}

          <details className="group rounded-2xl border border-white/12 px-5 py-4 open:pb-5">
            <summary className={`relative flex cursor-pointer list-none items-center justify-center rounded-lg font-display text-2xl font-extrabold [&::-webkit-details-marker]:hidden ${FOCUS}`}>
              Как играть
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" className="absolute right-0 transition-transform group-open:rotate-45 motion-reduce:transition-none" aria-hidden>
                <path d="M12 5v14M5 12h14" />
              </svg>
            </summary>
            <ol className="mt-4 list-decimal space-y-2 pl-5 leading-relaxed text-white/75 marker:font-display marker:text-white/40">
              {RULES.map((rule) => (
                <li key={rule}>{rule}</li>
              ))}
            </ol>
            <p className="mt-4 leading-relaxed text-white/75">
              <b className="text-white">Ведущему</b> нужны компьютер с Chrome, расширение и вход в TikTok: пульт подскажет, как поставить. <b className="text-white">Игрокам</b> хватит телефона и открытых вкладок «Репосты» и «Понравившиеся».
            </p>
          </details>
        </nav>

        <footer className="text-center text-sm leading-relaxed text-white/50">
          Неофициальный проект, с TikTok не связан.{' '}
          <Link to="/privacy" className={`rounded underline underline-offset-4 hover:text-white ${FOCUS}`}>
            Данные и условия
          </Link>
        </footer>
      </div>
    </div>
  );
}
