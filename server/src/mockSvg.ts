// Картинка-заглушка для фото-постов демо-режима: её рисует и сайт, и ноутбук.

/** Картинка-заглушка 9:16 для фото-постов мока. */
export function mockSvg(n: number): string {
  const hue = (n * 47) % 360;
  const hue2 = (hue + 60) % 360;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="1280" viewBox="0 0 720 1280">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue} 70% 55%)"/><stop offset="1" stop-color="hsl(${hue2} 70% 35%)"/></linearGradient></defs>
<rect width="720" height="1280" fill="url(#g)"/>
<circle cx="${200 + (n % 300)}" cy="${400 + (n % 500)}" r="${120 + (n % 80)}" fill="rgba(255,255,255,.18)"/>
<text x="360" y="660" font-family="Helvetica, Arial" font-size="120" font-weight="700" text-anchor="middle" fill="white">#${n}</text>
<text x="360" y="760" font-family="Helvetica, Arial" font-size="40" text-anchor="middle" fill="rgba(255,255,255,.8)">тестовая картинка</text>
</svg>`;
}
