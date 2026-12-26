// «Как играть»: правила на снимках одной настоящей партии. Игроки и посты на них выдуманные.
// Числа должны совпадать со scoreFor и OWNER_BONUS в server/src/engine.ts.

import { Link } from 'react-router-dom';
import collect from '../assets/how/collect.webp';
import confirm from '../assets/how/confirm.webp';
import ext from '../assets/how/ext.webp';
import fooled from '../assets/how/fooled.webp';
import join from '../assets/how/join.webp';
import owner from '../assets/how/owner.webp';
import podium from '../assets/how/podium.webp';
import reveal from '../assets/how/reveal.webp';
import right from '../assets/how/right.webp';
import round from '../assets/how/round.webp';
import vote from '../assets/how/vote.webp';
import { InstallSteps } from '../host/InstallSteps';
import { FOCUS, Kbd } from '../host/parts';
import { Logo } from '../ui/kit';

const LINK = `rounded underline underline-offset-4 hover:text-white ${FOCUS}`;

const SECTIONS = [
  ['round', 'Раунд'],
  ['score', 'Очки'],
  ['player', 'Игроку'],
  ['host', 'Ведущему'],
] as const;

export default function How() {
  return (
    <div className="min-h-full bg-ink">
      <main className="mx-auto max-w-4xl space-y-20 px-6 py-10 leading-relaxed text-white/75">
        <header className="space-y-6">
          <Link to="/" className={`inline-block rounded-lg text-white ${FOCUS}`} aria-label="На главную">
            <Logo size={20} />
          </Link>
          <div className="space-y-4">
            <h1 className="font-display text-4xl font-extrabold text-white sm:text-5xl">Как играть</h1>
            <p className="max-w-[60ch] text-lg">
              На общем экране крутится репост или лайк кого-то из вас. Остальные угадывают с телефона, чей он. Нужны хотя бы двое, интереснее от четырёх, максимум&nbsp;восемь.
            </p>
          </div>
          <nav aria-label="Разделы" className="flex flex-wrap gap-2">
            {SECTIONS.map(([id, title]) => (
              <a key={id} href={`#${id}`} className={`rounded-xl bg-white/8 px-4 py-2 font-semibold text-white hover:bg-white/15 ${FOCUS}`}>
                {title}
              </a>
            ))}
          </nav>
        </header>

        <Section id="round" title="Как идёт раунд">
          <Step n={1} title="Смотрите пост на общем экране">
            <p>Вместо имени стоит «???». Слева идёт время, справа счёт.</p>
            <Screen src={round} eager alt="Общий экран: в центре мем про картошку, слева таймер, справа счёт четырёх игроков" />
          </Step>
          <Step n={2} title="Угадайте, чей он">
            <div className="grid items-start gap-8 sm:grid-cols-2">
              <Phone src={vote} alt="Телефон: вопрос «Чей это репост?» и кнопки с именами" caption="Пост чужой: нажмите имя. Чем быстрее, тем больше очков." />
              <Phone src={owner} alt="Телефон владельца поста: те же кнопки и бледная подсказка «это твой»" caption="Пост ваш: об этом скажет бледная строка над именами. Не выдавайте себя и нажмите кого-нибудь для вида." />
            </div>
          </Step>
          <Step n={3} title="Узнайте ответ">
            <p>Когда ответили все или вышло время, экран показывает владельца и кто на кого подумал.</p>
            <Screen src={reveal} alt="Общий экран после раскрытия: имя владельца, голоса игроков и полученные очки" />
          </Step>
        </Section>

        <Section id="score" title="За что дают очки">
          <dl className="divide-y divide-white/12 border-y border-white/12">
            <Score points="500–1000" what="Угадали владельца">
              Если на ответ 20 секунд: сразу —&nbsp;почти 1000, через 10&nbsp;секунд —&nbsp;750, в&nbsp;последний миг —&nbsp;500.
            </Score>
            <Score points="+250" what="Обманули игрока">
              Очки получает владелец поста за каждого, кто выбрал не его. Обманули троих —&nbsp;750.
            </Score>
            <Score points="0" what="Ошиблись или не успели">
              Очки не отнимают.
            </Score>
          </dl>
          <div className="grid items-start gap-8 sm:grid-cols-2">
            <Phone src={right} alt="Телефон: «Верно» и число полученных очков" caption="Ответ верный и быстрый." />
            <Phone src={fooled} alt="Телефон владельца: «Обманули 1 из 3», плюс 250 очков" caption="Владелец того же поста: один игрок ошибся." />
          </div>
          <p>Если один пост репостнули двое, верным будет любой из них. В конце подиум, и можно сразу сыграть ещё раз на других постах.</p>
          <Screen src={podium} alt="Итоги партии: подиум с тремя первыми местами" />
        </Section>

        <Section id="player" title="Если вы игрок">
          <p>Нужен только телефон. Перед игрой откройте в TikTok вкладки «Репосты» и «Понравившиеся» для всех, иначе ваших постов в игре не будет. Угадывать чужие всё равно сможете.</p>
          <div className="grid items-start gap-8 sm:grid-cols-2">
            <Phone src={join} alt="Телефон: форма входа с именем и ником TikTok" caption="Наведите камеру на QR-код ведущего, впишите имя и свой ник в TikTok." />
            <Phone src={confirm} alt="Телефон: карточка профиля с вопросом «Это вы?»" caption="Проверьте, что профиль ваш, и нажмите «Да, это я»." />
          </div>
        </Section>

        <Section id="host" title="Если вы ведущий">
          <p>Нужны компьютер, Chrome и вход в TikTok. Играть тоже можно: войдите в комнату со своего телефона.</p>
          <Step n={1} title="Один раз поставьте расширение">
            <InstallSteps />
            <Screen src={ext} height={756} alt="Страница расширений Chrome: справа вверху «Режим разработчика», слева кнопка загрузки распакованного расширения" />
          </Step>
          <Step n={2} title="Позовите друзей и соберите репосты">
            <p>
              Нажмите на главной «Я ведущий» и покажите гостям QR-код. Когда все подтвердят профили, нажмите кнопку сбора. Аккаунт, под которым вы вошли, TikTok может ограничить:{' '}
              <Link to="/privacy" className={LINK}>
                подробнее
              </Link>
              .
            </p>
            <Screen src={collect} height={418} alt="Пульт ведущего: список игроков, предупреждение и кнопка «Понятно, собрать репосты»" />
          </Step>
          <Step n={3} title="Откройте доску и начните">
            <p>
              Кнопка «Открыть доску» откроет общий экран: выведите его на телевизор. Затем нажмите «Начать». Если вы не в одной комнате, выберите «Каждый на телефоне», и доска не понадобится.
            </p>
            <p className="flex flex-wrap items-center gap-x-5 gap-y-2">
              <span>
                <Kbd>Пробел</Kbd> раскрыть и дальше
              </span>
              <span>
                <Kbd>P</Kbd> пауза
              </span>
              <span>
                <Kbd>S</Kbd> пропустить пост
              </span>
            </p>
          </Step>
        </Section>

        <nav aria-label="Начать" className="grid gap-3.5 sm:grid-cols-2">
          <Link to="/host" className={`card-back rounded-2xl px-5 py-5 text-center font-display text-xl font-extrabold text-white ${FOCUS}`}>
            Я ведущий
          </Link>
          <Link to="/join" className={`rounded-2xl bg-paper px-5 py-5 text-center font-display text-xl font-extrabold text-ink ${FOCUS}`}>
            Я играю
          </Link>
        </nav>
      </main>
    </div>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-6 space-y-8">
      <h2 className="font-display text-2xl font-extrabold text-white sm:text-3xl">{title}</h2>
      {children}
    </section>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-4">
      <h3 className="flex items-baseline gap-3 text-xl font-bold text-white">
        <span className="font-display font-extrabold text-brand">{n}</span>
        {title}
      </h3>
      {children}
    </div>
  );
}

function Score({ points, what, children }: { points: string; what: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-x-6 gap-y-1 py-4 sm:grid-cols-[11rem_1fr]">
      <dt className="font-display text-xl font-extrabold text-brand-2">{points}</dt>
      <dd>
        <b className="block text-white">{what}</b>
        {children}
      </dd>
    </div>
  );
}

/** Снимок общего экрана или пульта, ширина 1600. */
function Screen({ src, alt, eager, height = 950 }: { src: string; alt: string; eager?: boolean; height?: number }) {
  return <img src={src} alt={alt} width={1600} height={height} loading={eager ? 'eager' : 'lazy'} className="h-auto w-full rounded-2xl border border-white/12" />;
}

/** Снимок телефона с подписью. Размер задан: страница не прыгает, пока картинка грузится. */
function Phone({ src, alt, caption }: { src: string; alt: string; caption: string }) {
  return (
    <figure className="mx-auto w-full max-w-[17rem] space-y-3">
      <img src={src} alt={alt} width={375} height={690} loading="lazy" className="h-auto w-full rounded-3xl border border-white/20" />
      <figcaption>{caption}</figcaption>
    </figure>
  );
}
