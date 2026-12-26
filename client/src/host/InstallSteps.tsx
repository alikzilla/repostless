import { EXTENSION_URL } from './collector';
import { FOCUS } from './parts';

/** Установка расширения по шагам: на пульте и на странице «Как играть». */
export function InstallSteps({ className = '' }: { className?: string }) {
  return (
    <ol className={`max-w-[68ch] list-decimal space-y-1.5 pl-5 leading-relaxed text-white/70 marker:text-white/40 ${className}`}>
      <li>
        <a href={`${EXTENSION_URL}/archive/refs/heads/main.zip`} className={`rounded font-semibold text-white underline underline-offset-4 ${FOCUS}`}>
          Скачайте архив
        </a>{' '}
        и распакуйте. Папку потом не удаляйте.
      </li>
      <li>
        Откройте в новой вкладке <code className="rounded bg-white/10 px-1.5 py-0.5 text-white">chrome://extensions</code> и включите справа вверху «Режим разработчика».
      </li>
      <li>Нажмите «Загрузить распакованное расширение» и выберите в архиве папку extension.</li>
      <li>Войдите в TikTok в этом же Chrome и обновите страницу ведущего.</li>
    </ol>
  );
}
