/** Телефон или планшет: расширений Chrome там нет, вести игру не получится. */
export function isHandheld(nav: Pick<Navigator, 'userAgent' | 'maxTouchPoints'> = navigator): boolean {
  // iPad представляется компьютером Mac, но у настоящего Mac нет сенсорного экрана.
  return /Android|iPhone|iPad|iPod|Mobile/i.test(nav.userAgent) || (/Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1);
}

/** Chrome и браузеры на его основе: только в них встанет расширение. */
export const isChromium = (ua = navigator.userAgent): boolean => /Chrome\//.test(ua);
