"""Сбор репостов и лайков через настоящий Chromium: подписи запросов делает сама страница TikTok."""

from __future__ import annotations

import json
import re
import sys
import time
from pathlib import Path

from playwright.sync_api import Page, Response, sync_playwright

from .media import attach_photo_media
from .models import Post, ScrapeResult, UserInfo, combine_sources, normalize_username
from .parse import classify_profile_html, merge_posts, parse_item_list

DATA_DIR = Path(__file__).resolve().parents[2] / "data"
DEFAULT_MEDIA_ROOT = DATA_DIR / "cache"
# Постоянный профиль браузера: решённая однажды капча остаётся в cookies.
BROWSER_PROFILE_DIR = DATA_DIR / "browser-profile"

# Вкладки профиля, которые собираем. Ответы TikTok ловим по адресу API.
# Репосты проверены вживую; лайки собраны по тому же образцу и требуют проверки
# на открытом профиле (адрес API у TikTok может отличаться — ловим все известные варианты).
SOURCES = {
    "reposts": {
        "kind": "repost",
        "api": ("/api/repost/item_list",),
        "selectors": ("[data-e2e='repost-tab']", "[data-e2e='reposts-tab']"),
        "names": re.compile(r"^\s*(reposts?|репост\w*)\s*$", re.I),
    },
    "likes": {
        "kind": "like",
        "api": ("/api/favorite/item_list", "/api/user/liked", "/api/like/item_list"),
        "selectors": ("[data-e2e='liked-tab']", "[data-e2e='likes-tab']"),
        "names": re.compile(r"^\s*(liked|likes|понравившиеся)\s*$", re.I),
    },
}
ALL_API = tuple(api for src in SOURCES.values() for api in src["api"])
USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36"
)
CAPTCHA_SELECTORS = (
    "#captcha-verify-container-main-page",
    "#tiktok-verify-ele",
    "#captcha_container",
    ".captcha-verify-container",
    "[id*='captcha-verify']",
    "iframe[src*='captcha']",
)
PROFILE_DATA_SELECTOR = "script#__UNIVERSAL_DATA_FOR_REHYDRATION__"
PROFILE_WAIT_MS = 20000
TAB_OR_CAPTCHA_WAIT_S = 15
CAPTCHA_WAIT_S = 120
IDLE_SCROLLS_TO_STOP = 3


def log(message: str) -> None:
    print(f"[scraper] {message}", file=sys.stderr, flush=True)


def profile_line(user: UserInfo) -> str:
    """Строка для агента: профиль известен раньше, чем собраны вкладки, — карточка «Это вы?» появляется сразу."""
    return "PROFILE " + json.dumps(user.to_dict(), ensure_ascii=False)


def detect_captcha(page: Page) -> bool:
    for selector in CAPTCHA_SELECTORS:
        try:
            if page.locator(selector).first.is_visible(timeout=200):
                return True
        except Exception:
            continue
    return False


def wait_out_captcha(page: Page, headful: bool) -> bool:
    """True — капчи нет (или её решили в окне). False — капча и решать некому."""
    if not detect_captcha(page):
        return True
    if not headful:
        return False
    log("капча: решите её в окне браузера")
    deadline = time.monotonic() + CAPTCHA_WAIT_S
    while time.monotonic() < deadline:
        page.wait_for_timeout(1000)
        if not detect_captcha(page):
            log("капча решена")
            return True
    return False


def _visible_tab(page: Page, source: str):
    spec = SOURCES[source]
    candidates = [page.locator(sel).first for sel in spec["selectors"]]
    candidates += [
        page.get_by_role("tab", name=spec["names"]).first,
        page.get_by_text(spec["names"]).first,
    ]
    for loc in candidates:
        try:
            if loc.is_visible():
                return loc
        except Exception:
            continue
    return None


def wait_tab_or_captcha(page: Page, headful: bool, source: str, wait_s: float = TAB_OR_CAPTCHA_WAIT_S):
    """Ждём вкладку профиля. Капча по дороге — решаем (в окне) или сдаёмся.

    Возвращает (вкладка | None, капча_не_решена: bool).
    """
    deadline = time.monotonic() + wait_s
    while time.monotonic() < deadline:
        if detect_captcha(page):
            if not wait_out_captcha(page, headful):
                return None, True
            deadline = time.monotonic() + wait_s
        tab = _visible_tab(page, source)
        if tab is not None:
            return tab, False
        page.wait_for_timeout(500)
    return None, detect_captcha(page)


def scrape_reposts(
    username: str,
    count: int = 30,
    headful: bool = False,
    media_root: Path = DEFAULT_MEDIA_ROOT,
    dump_raw: Path | None = None,
    timeout_s: int = 60,
    sources: tuple[str, ...] = ("reposts", "likes"),
) -> ScrapeResult:
    started = time.monotonic()

    def done(status, user=None, posts=(), error=None, dropped=0, sources=None) -> ScrapeResult:
        took = int((time.monotonic() - started) * 1000)
        log(f"{status} за {took} мс" + (f" ({error})" if error else ""))
        return ScrapeResult(status, user, list(posts), took, error, dropped, dict(sources or {}))

    try:
        nick = normalize_username(username)
    except ValueError:
        return done("error", error="bad_username")

    if dump_raw:
        dump_raw.mkdir(parents=True, exist_ok=True)

    try:
        BROWSER_PROFILE_DIR.mkdir(parents=True, exist_ok=True)
        with sync_playwright() as pw:
            context = pw.chromium.launch_persistent_context(
                str(BROWSER_PROFILE_DIR),
                headless=not headful,
                locale="en-US",
                user_agent=USER_AGENT,
                viewport={"width": 1280, "height": 900},
            )
            try:
                return _scrape(context, nick, count, headful, media_root, dump_raw, started, timeout_s, done, sources)
            finally:
                context.close()
    except Exception as exc:  # noqa: BLE001 — наружу только ScrapeResult
        return done("error", error=f"{type(exc).__name__}: {exc}")


def _scrape(context, nick, count, headful, media_root, dump_raw, started, timeout_s, done, sources) -> ScrapeResult:
    deadline = started + timeout_s
    page = context.new_page()
    responses: list[Response] = []
    page.on("response", lambda r: responses.append(r) if any(api in r.url for api in ALL_API) else None)

    log(f"открываю профиль @{nick}")
    page.goto(f"https://www.tiktok.com/@{nick}", wait_until="domcontentloaded", timeout=timeout_s * 1000)
    # Первым приходит WAF-заглушка «Please wait…»: её JS проходит проверку и
    # перезагружает страницу. Ждём, пока появятся данные настоящего профиля.
    try:
        page.wait_for_selector(PROFILE_DATA_SELECTOR, state="attached", timeout=PROFILE_WAIT_MS)
    except Exception:
        log("данные профиля не появились — разбираю то, что есть")
    html = page.content()
    if dump_raw:
        (dump_raw / "profile.html").write_text(html)

    profile = classify_profile_html(html)
    log(f"профиль: {profile.status} (statusCode={profile.status_code})")
    if profile.user:
        print(profile_line(profile.user), file=sys.stderr, flush=True)
    if profile.status == "not_found":
        return done("not_found", error=f"status_code_{profile.status_code}")
    if profile.status == "private":
        return done("private", profile.user, error="account_private", sources={s: "private" for s in sources})

    statuses: dict[str, str] = {}
    errors: list[str] = []
    collected: list[Post] = []
    for i, source in enumerate(sources):
        # Первая вкладка ждёт загрузку профиля, следующие уже на странице.
        status, posts, error = _collect_tab(
            page, responses, source, count, headful, dump_raw, wait_s=TAB_OR_CAPTCHA_WAIT_S if i == 0 else 5
        )
        if status == "error" and profile.status == "unknown" and error == "tab_missing":
            status, error = "error", "profile_unrecognized"
        statuses[source] = status
        if error:
            errors.append(f"{source}:{error}")
        log(f"{source}: {status}, постов {len(posts)}")
        seen = {p.id for p in collected}
        collected += [p for p in posts if p.id not in seen]
        if status == "captcha":
            break
        # Время, потраченное человеком на капчу, не съедает время на вкладки.
        deadline = max(deadline, time.monotonic() + 20)

    overall = combine_sources(statuses)
    error = ", ".join(errors) or None
    if overall != "ok":
        return done(overall, profile.user, error=error, sources=statuses)

    def fetch(url: str) -> bytes | None:
        resp = context.request.get(url, timeout=15000)
        return resp.body() if resp.ok else None

    kept: list[Post] = []
    dropped = 0
    for post in collected:
        result = attach_photo_media(post, fetch, media_root)
        if result is None:
            dropped += 1
        else:
            kept.append(result)
    if not kept:
        return done("empty", profile.user, error="all_photo_downloads_failed", dropped=dropped, sources=statuses)
    return done("ok", profile.user, kept, error=error, dropped=dropped, sources=statuses)


def _collect_tab(page: Page, responses: list, source: str, count: int, headful: bool, dump_raw, wait_s: float):
    """Открыть вкладку и прокрутить её. Возвращает (статус, посты, ошибка)."""
    spec = SOURCES[source]
    tab, captcha_left = wait_tab_or_captcha(page, headful, source, wait_s)
    if captcha_left:
        return "captcha", [], "captcha"
    if tab is None:
        # Вкладку не показывают, если она скрыта настройками приватности.
        return "private", [], "tab_missing"

    start_index = len(responses)
    tab.click()
    log(f"вкладка {source} открыта")
    tab_deadline = time.monotonic() + 40

    def mine(r) -> bool:
        return any(api in r.url for api in spec["api"])

    posts: list[Post] = []
    seen = start_index
    got = 0
    has_more = True
    idle = 0
    while time.monotonic() < tab_deadline:
        page.wait_for_timeout(1200)
        if detect_captcha(page) and not wait_out_captcha(page, headful):
            return "captcha", posts, "captcha"
        new = [r for r in responses[seen:] if mine(r)]
        seen = len(responses)
        for response in new:
            try:
                payload = response.json()
            except Exception:
                continue
            got += 1
            if dump_raw:
                n = len(list(dump_raw.glob(f"{source}_*.json"))) + 1
                (dump_raw / f"{source}_{n}.json").write_text(json.dumps(payload, ensure_ascii=False))
            page_posts, has_more = parse_item_list(payload)
            for p in page_posts:
                p.kind = spec["kind"]
            posts = merge_posts(posts, page_posts, count)
        log(f"{source}: собрано {len(posts)}, ответов {got}, hasMore={has_more}")
        if len(posts) >= count or (got > 0 and not has_more):
            break
        idle = idle + 1 if not new else 0
        if idle >= IDLE_SCROLLS_TO_STOP and got > 0:
            break
        # Вкладка открылась, а ответов нет совсем: у лайков это значит «скрыты».
        if idle >= IDLE_SCROLLS_TO_STOP + 2 and got == 0:
            break
        page.mouse.wheel(0, 4000)

    if got == 0:
        if detect_captcha(page):
            return "captcha", [], "captcha"
        return ("private", [], "no_responses") if source == "likes" else ("error", [], "no_responses")
    if not posts:
        return "empty", [], None
    return "ok", posts, None
