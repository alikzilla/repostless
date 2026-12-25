"""Репосты через Apify: TikTok не отдаёт вкладку «Репосты» нашему браузеру, а готовые акторы Apify умеют.

Бесплатный тариф Apify — $5 в месяц без карты; когда они кончаются, Apify отвечает 402
до следующего месяца, денег сверх этого не списывает. По умолчанию актор
maximedupre/tiktok-reposts (около $0.003 за репост); разбор понимает и формат
clockworks/tiktok-scraper, его можно выбрать через APIFY_REPOSTS_ACTOR.
"""

from __future__ import annotations

import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any, Callable

from .models import Post, Stats, Status

DEFAULT_ACTOR = "maximedupre/tiktok-reposts"
API = "https://api.apify.com/v2"
# Актор собирает репост примерно за 7,5 с: 30 штук — почти четыре минуты.
# Не успел — берём то, что собрано.
RUN_TIMEOUT_S = 240
# Сколько ждём запуск сами, вместе с его стартом.
WAIT_S = RUN_TIMEOUT_S + 20
# Актор отдаёт только начало вкладки, случайные репосты из глубины не попросить.
# Поэтому берём с запасом, а игра выбирает из них случайные 3–8 (обычно 6) на партию.
DEFAULT_COUNT = 30
# Потолок цены одного запуска: 30 репостов у дефолтного актора стоят около $0.10 вместе со стартом.
MAX_CHARGE_USD = 0.12
ENV_FILE = Path(__file__).resolve().parents[2] / ".env"

_ERROR_CODES: dict[str, Status] = {
    "PROFILE_PRIVATE": "private",
    "NOT_FOUND": "not_found",
    "PROFILE_REPOSTS_EMPTY": "empty",
    "PROFILE_EMPTY": "empty",
}


@dataclass
class ApifyResult:
    status: Status
    posts: list[Post] = field(default_factory=list)
    error: str | None = None


def load_token(env_file: Path = ENV_FILE) -> str | None:
    """APIFY_TOKEN из окружения или из .env в корне проекта (как у агента)."""
    if os.environ.get("APIFY_TOKEN"):
        return os.environ["APIFY_TOKEN"]
    try:
        lines = env_file.read_text(encoding="utf-8").splitlines()
    except OSError:
        return None
    for line in lines:
        key, sep, value = line.partition("=")
        if sep and key.strip() == "APIFY_TOKEN":
            return value.strip().strip("'\"") or None
    return None


def load_actor() -> str:
    return os.environ.get("APIFY_REPOSTS_ACTOR") or DEFAULT_ACTOR


def repost_count(requested: int) -> int:
    """Каждый репост платный: не больше APIFY_REPOSTS_COUNT (по умолчанию 30)."""
    limit = _int(os.environ.get("APIFY_REPOSTS_COUNT"))
    return min(requested, limit if limit > 0 else DEFAULT_COUNT)


def _int(value: Any) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return 0


def _epoch(value: Any) -> int:
    if isinstance(value, (int, float)):
        return int(value)
    if isinstance(value, str) and value:
        try:
            return int(datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp())
        except ValueError:
            return _int(value)
    return 0


def _maximedupre(item: dict) -> Post:
    creator = item.get("originalCreator") or {}
    media = item.get("media") or {}
    music = item.get("music") or {}
    eng = item.get("engagement") or {}
    images = sorted(media.get("images") or [], key=lambda i: _int((i or {}).get("position")))
    image_urls = [i["url"] for i in images if (i or {}).get("url")]
    cover = ((media.get("cover") or {}).get("url")) or (image_urls[0] if image_urls else "")
    return Post(
        id=str(item["repostId"]),
        type="photo" if image_urls else "video",
        author_unique_id=creator.get("username") or "",
        author_nickname=creator.get("displayName") or creator.get("username") or "",
        author_avatar=creator.get("avatar") or creator.get("avatarUrl") or "",
        desc=item.get("caption") or "",
        music_title=music.get("title") or "",
        cover=cover,
        create_time=_epoch(item.get("createdAt")),
        stats=Stats(
            likes=_int(eng.get("likeCount")),
            comments=_int(eng.get("commentCount")),
            saves=_int(eng.get("collectCount")),
            shares=_int(eng.get("shareCount")),
        ),
        image_urls=image_urls,
        music_url=music.get("audioUrl") or "",
    )


def _clockworks(item: dict) -> Post:
    author = item.get("authorMeta") or {}
    music = item.get("musicMeta") or {}
    slides = item.get("slideshowImageLinks") or []
    image_urls = [s.get("tiktokLink") or s.get("downloadLink") for s in slides if isinstance(s, dict)]
    image_urls = [u for u in image_urls if u]
    is_photo = bool(item.get("isSlideshow")) and bool(image_urls)
    cover = (item.get("videoMeta") or {}).get("coverUrl") or (image_urls[0] if image_urls else "")
    return Post(
        id=str(item["id"]),
        type="photo" if is_photo else "video",
        author_unique_id=author.get("name") or "",
        author_nickname=author.get("nickName") or author.get("name") or "",
        author_avatar=author.get("avatar") or author.get("originalAvatarUrl") or "",
        desc=item.get("text") or "",
        music_title=music.get("musicName") or "",
        cover=cover,
        create_time=_epoch(item.get("createTime") or item.get("createTimeISO")),
        stats=Stats(
            likes=_int(item.get("diggCount")),
            comments=_int(item.get("commentCount")),
            saves=_int(item.get("collectCount")),
            shares=_int(item.get("shareCount")),
        ),
        image_urls=image_urls if is_photo else [],
        music_url=music.get("playUrl") or "",
    )


def to_post(item: dict) -> Post | None:
    """Строка датасета → пост игры. Понимает форматы maximedupre и clockworks."""
    if not isinstance(item, dict):
        return None
    if item.get("repostId"):
        post = _maximedupre(item)
    elif item.get("id") and (item.get("authorMeta") or item.get("text") is not None):
        post = _clockworks(item)
    else:
        return None
    post.kind = "repost"
    return post


def parse_items(items: list, limit: int) -> ApifyResult:
    posts: list[Post] = []
    seen: set[str] = set()
    error_status: Status | None = None
    error_code: str | None = None
    for item in items if isinstance(items, list) else []:
        if isinstance(item, dict) and item.get("errorCode"):
            error_code = str(item["errorCode"])
            error_status = _ERROR_CODES.get(error_code, "error")
            continue
        post = to_post(item)
        if post and post.id not in seen:
            seen.add(post.id)
            posts.append(post)
    if posts:
        return ApifyResult("ok", posts[:limit])
    if error_status:
        return ApifyResult(error_status, [], None if error_status in ("empty",) else f"apify_{error_code}")
    return ApifyResult("empty")


def actor_input(actor: str, nick: str, count: int) -> dict:
    if "clockworks" in actor:
        return {
            "profiles": [nick],
            "profileScrapeSections": ["reposts"],
            "resultsPerPage": count,
            "shouldDownloadCovers": False,
            "shouldDownloadSlideshowImages": False,
            "shouldDownloadSubtitles": False,
            "shouldDownloadVideos": False,
        }
    return {"profiles": [nick], "maxItemsPerProfile": count}


Opener = Callable[..., Any]


def _http_error(exc: urllib.error.HTTPError) -> str:
    try:
        info = json.loads(exc.read() or b"{}").get("error") or {}
        text = f"{info.get('type')} {info.get('message')}".lower()
    except (ValueError, AttributeError, OSError):
        text = ""
    # Исчерпанный месячный лимит приходит и как 402, и как 403 с пояснением.
    if exc.code == 402 or (exc.code == 403 and ("usage" in text or "limit" in text)):
        return "apify_no_credit"
    if exc.code in (401, 403):
        return "apify_token"
    return f"apify_http_{exc.code}"


def fetch_reposts(
    nick: str,
    count: int,
    token: str,
    actor: str = DEFAULT_ACTOR,
    opener: Opener = urllib.request.urlopen,
) -> ApifyResult:
    """Запустить актор, дождаться и разобрать датасет. Наружу — только ApifyResult.

    Не run-sync: он при тайм-ауте отвечает 400 и теряет уже собранное и оплаченное.
    """
    actor_id = actor.replace("/", "~")

    def call(path: str, body: dict | None = None, method: str = "GET") -> Any:
        request = urllib.request.Request(
            API + path,
            data=json.dumps(body).encode() if body is not None else None,
            headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
            method=method,
        )
        with opener(request, timeout=40) as response:
            return json.loads(response.read() or b"null")

    query = urllib.parse.urlencode({"timeout": RUN_TIMEOUT_S, "maxItems": count, "maxTotalChargeUsd": MAX_CHARGE_USD})
    try:
        run = call(
            f"/actors/{urllib.parse.quote(actor_id, safe='~')}/runs?{query}",
            actor_input(actor_id, nick, count),
            "POST",
        )["data"]
        deadline = time.monotonic() + WAIT_S
        while run["status"] in ("READY", "RUNNING", "TIMING-OUT", "ABORTING"):
            if time.monotonic() >= deadline:
                call(f"/actor-runs/{run['id']}/abort", {}, "POST")
                run["status"] = "TIMED-OUT"
                break
            # Apify сам держит запрос, пока запуск не кончится (до 15 с).
            run = call(f"/actor-runs/{run['id']}?waitForFinish=15")["data"]
        items = call(f"/datasets/{run['defaultDatasetId']}/items?clean=1&limit={count}")
    except urllib.error.HTTPError as exc:
        return ApifyResult("error", [], _http_error(exc))
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        return ApifyResult("error", [], f"apify_network: {exc}")
    except (ValueError, KeyError, TypeError):
        return ApifyResult("error", [], "apify_bad_json")

    result = parse_items(items, count)
    if run["status"] != "SUCCEEDED" and result.status == "empty" and not items:
        return ApifyResult("error", [], "apify_timeout" if run["status"] == "TIMED-OUT" else "apify_run_failed")
    return result
