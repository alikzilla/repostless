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

export default function Landing() {
  return (
    <div className="grid min-h-full place-items-center bg-ink">
      <div className="flex w-full max-w-md flex-col gap-10 px-6 py-12">
        <header className="space-y-4 text-center">
          <h1 className="flex items-center justify-center gap-[0.3em] font-display text-[clamp(2.1rem,10vw,3.25rem)] font-extrabold leading-none tracking-tight">
            <LogoMark size={0} className="h-[1.1em] w-auto shrink-0 text-brand" />
            {GAME_TITLE}
          </h1>
          <p className="text-balance text-lg leading-snug text-white/70">Угадайте, кто из друзей репостнул это видео</p>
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

          <Link to="/how" className={`block rounded-2xl border border-white/12 px-5 py-4 text-center transition-colors hover:border-white/30 ${FOCUS}`}>
            <span className="block font-display text-2xl font-extrabold">Как играть</span>
            <span className="block text-sm font-medium text-white/60">правила и примеры в картинках</span>
          </Link>
        </nav>

        <footer className="text-center text-sm leading-relaxed text-white/50">
          Неофициальный проект, с TikTok не связан.
          <br />
          <Link to="/privacy" className={`inline-block rounded underline underline-offset-4 hover:text-white ${FOCUS}`}>
            Данные и условия
          </Link>
        </footer>
      </div>
    </div>
  );
}
