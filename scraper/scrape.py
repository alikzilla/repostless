"""CLI: uv run scrape.py --user <ник> [--count 30] [--sources reposts,likes] [--headful] — печатает один JSON в stdout."""

import argparse
import json
from pathlib import Path

from repost.browser import DEFAULT_MEDIA_ROOT, scrape_reposts


def main() -> None:
    parser = argparse.ArgumentParser(description="Репосты и лайки TikTok-пользователя в JSON")
    parser.add_argument("--user", required=True, help="ник, @ник или ссылка на профиль")
    parser.add_argument("--count", type=int, default=30, help="сколько постов с каждой вкладки")
    parser.add_argument("--sources", default="reposts,likes", help="какие вкладки собрать: reposts, likes")
    parser.add_argument("--headful", action="store_true", help="показать окно браузера (для капчи)")
    parser.add_argument("--media-root", type=Path, default=DEFAULT_MEDIA_ROOT)
    parser.add_argument("--dump-raw", type=Path, default=None, help="сохранить сырые ответы TikTok сюда")
    args = parser.parse_args()

    result = scrape_reposts(
        args.user,
        count=args.count,
        headful=args.headful,
        media_root=args.media_root,
        dump_raw=args.dump_raw,
        sources=tuple(x.strip() for x in args.sources.split(",") if x.strip()),
    )
    print(json.dumps(result.to_dict(), ensure_ascii=False))


if __name__ == "__main__":
    main()
