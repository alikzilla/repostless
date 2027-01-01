// Какие данные берёт игра и сколько хранит. Сроки должны совпадать с кодом сервера и расширения.

import { Link } from 'react-router-dom';
import { FOCUS } from '../host/parts';
import { Logo } from '../ui/kit';

const LINK = `rounded underline underline-offset-4 hover:text-white ${FOCUS}`;

export default function Privacy() {
  return (
    <main className="mx-auto max-w-2xl space-y-8 px-6 py-10 leading-relaxed text-white/75">
      <Link to="/" className={`inline-block rounded-lg ${FOCUS}`} aria-label="На главную">
        <Logo size={20} />
      </Link>
      <h1 className="whitespace-nowrap font-display text-[clamp(1.25rem,7vw,1.875rem)] font-extrabold text-white">Данные и условия</h1>
      <Part title="Коротко">
        <p>Repostless — неофициальная игра для компании друзей. С TikTok она не связана, рекламы и слежки в ней нет, данные мы не продаём.</p>
      </Part>
      <Part title="Что берёт игра">
        <ul className="list-disc space-y-2 pl-5">
          <li>Имя и ник TikTok, которые вы ввели, и открытые данные профиля: имя, аватар, число подписчиков.</li>
          <li>Репосты и лайки с открытых вкладок профиля: сколько указал ведущий, но не больше 40 каждого вида. Их собирает расширение Chrome у ведущего.</li>
          <li>Ответы и очки в партии.</li>
        </ul>
        <p>Участники комнаты увидят эти посты и узнают, что они ваши. Пароль от TikTok игра не спрашивает.</p>
      </Part>
      <Part title="Сколько хранится">
        <ul className="list-disc space-y-2 pl-5">
          <li>Комната с игроками, постами и очками стирается через сутки.</li>
          <li>Картинки и музыка фото-постов — около 15 дней, иногда меньше.</li>
          <li>Номера показанных постов, без имён игроков, — до 90 дней, чтобы посты не повторялись.</li>
          <li>Найденные посты остаются в браузере ведущего на 14 дней. Имя, ник и аватар игрока — в его собственном браузере, пока он их не сотрёт.</li>
          <li>Зашифрованный отпечаток IP-адреса ведущего — до следующего дня, чтобы никто не создавал комнаты тысячами.</li>
        </ul>
      </Part>
      <Part title="Кто ещё получает данные">
        <p>Сайт работает на Cloudflare, у него есть технические журналы запросов с IP-адресами. Видео показывает плеер TikTok, поэтому TikTok видит устройство, на котором они идут.</p>
      </Part>
      <Part title="Если вы ведущий">
        <p>
          Автоматический сбор нарушает условия TikTok. Аккаунт, под которым вы вошли, могут ограничить, поэтому лучше взять запасной. Собирайте посты только тех, кто согласился играть.
        </p>
      </Part>
      <Part title="Удалить свои данные">
        <p>
          Попросите ведущего убрать вас в лобби: ваши посты исчезнут из комнаты. Копия в браузере ведущего и картинки на сайте сотрутся сами в сроки выше. По другим вопросам напишите в{' '}
          <a href="https://github.com/alikzilla/repostless-extension/issues" target="_blank" rel="noreferrer" className={LINK}>
            обращения на GitHub
          </a>
          . Они открытые, личное туда не пишите.
        </p>
      </Part>
    </main>
  );
}

function Part({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="font-display text-xl font-bold text-white">{title}</h2>
      {children}
    </section>
  );
}
