"""CLI скрапера, печатает один JSON в stdout.

  uv run scrape.py --user <ник> [--count 30] [--sources reposts,likes] [--headful]
  uv run scrape.py --login          окно входа в TikTok: войти один раз руками
  uv run scrape.py --check-login    {"loggedIn": true|false}, без захода на сайт
  uv run scrape.py --import-clipboard        ждать экспорт cookies TikTok в буфере обмена и перенести вход
  uv run scrape.py --import-cookies <файл>   перенести вход из обычного браузера (JSON Cookie-Editor или cookies.txt)
"""

import argparse
import json
import sys
from pathlib import Path

from repost.browser import DEFAULT_MEDIA_ROOT, check_login, import_clipboard, import_cookies, login, scrape_reposts


def main() -> None:
    parser = argparse.ArgumentParser(description="Репосты и лайки TikTok-пользователя в JSON")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--user", help="ник, @ник или ссылка на профиль")
    mode.add_argument("--login", action="store_true", help="открыть окно и войти в TikTok (чужие репосты видны только после входа)")
    mode.add_argument("--check-login", action="store_true", help="проверить, есть ли вход в TikTok")
    mode.add_argument("--import-clipboard", action="store_true", help="перенести вход: ждать экспорт cookies tiktok.com в буфере обмена")
    mode.add_argument("--import-cookies", type=Path, metavar="ФАЙЛ", help="перенести вход из обычного браузера: экспорт cookies tiktok.com")
    parser.add_argument("--count", type=int, default=30, help="сколько постов с каждой вкладки")
    parser.add_argument("--sources", default="reposts,likes", help="какие вкладки собрать: reposts, likes")
    parser.add_argument("--headful", action="store_true", help="показать окно браузера (для капчи)")
    parser.add_argument("--media-root", type=Path, default=DEFAULT_MEDIA_ROOT)
    parser.add_argument("--dump-raw", type=Path, default=None, help="сохранить сырые ответы TikTok сюда")
    args = parser.parse_args()

    if args.import_cookies:
        try:
            ok = import_cookies(args.import_cookies)
        except (OSError, ValueError) as exc:
            parser.error(f"не смог прочитать cookies: {exc}")
        print(json.dumps({"loggedIn": ok}))
        sys.exit(0 if ok else 1)

    if args.import_clipboard:
        ok = import_clipboard()
        print(json.dumps({"loggedIn": ok}))
        sys.exit(0 if ok else 1)

    if args.login or args.check_login:
        ok = login() if args.login else check_login()
        print(json.dumps({"loggedIn": ok}))
        sys.exit(0 if ok else 1)

    sources = tuple(x.strip() for x in args.sources.split(",") if x.strip())
    unknown = [s for s in sources if s not in ("reposts", "likes")]
    if unknown or not sources:
        parser.error(f"неизвестные вкладки: {', '.join(unknown) or '(пусто)'}")

    result = scrape_reposts(
        args.user,
        count=args.count,
        headful=args.headful,
        media_root=args.media_root,
        dump_raw=args.dump_raw,
        sources=sources,
    )
    print(json.dumps(result.to_dict(), ensure_ascii=False))


if __name__ == "__main__":
    main()
