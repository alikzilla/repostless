// Когда видео доиграет в первый раз. Плеер сообщает позицию часто, а на сервер
// уходит только первая оценка и заметные сдвиги (видео подвисло, перемотали).

/** Насколько должна сдвинуться оценка конца, чтобы сообщить о ней снова, мс. */
export const DRIFT_MS = 1500;

/** Возвращает приёмник позиции плеера (секунды). `report` получает, сколько осталось до конца, мс. */
export function trackVideoEnd(report: (leftMs: number) => void) {
  let last = 0;
  let endsAt: number | null = null;
  let done = false;
  return (currentTime: number, duration: number, now: number): void => {
    if (done || !(duration > 0)) return;
    // Плеер крутит видео по кругу: позиция прыгнула с конца в начало — первый показ закончен.
    if (last > duration / 2 && currentTime < last - duration / 2) {
      done = true;
      report(0);
      return;
    }
    last = currentTime;
    const left = Math.max(0, duration - currentTime) * 1000;
    if (endsAt !== null && Math.abs(now + left - endsAt) < DRIFT_MS) return;
    endsAt = now + left;
    report(left);
  };
}
