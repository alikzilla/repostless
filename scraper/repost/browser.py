"""Сбор репостов через настоящий Chromium: подписи запросов делает сама страница TikTok."""

from __future__ import annotations

import json
import re
import sys
import time
from pathlib import Path

from playwright.sync_api import Page, Response, sync_playwright

from .media import attach_photo_media
from .models import Post, ScrapeResult, UserInfo, normalize_username
from .parse import classify_profile_html, merge_posts, parse_item_list

DATA_DIR = Path(__file__).resolve().parents[2] / "data"
DEFAULT_MEDIA_ROOT = DATA_DIR / "cache"
# Постоянный профиль браузера: решённая однажды капча остаётся в cookies.
BROWSER_PROFILE_DIR = DATA_DIR / "browser-profile"

REPOST_API = "/api/repost/item_list"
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
REPOST_TAB_SELECTORS = (
    "[data-e2e='repost-tab']",
    "[data-e2e='reposts-tab']",
)
PROFILE_DATA_SELECTOR = "script#__UNIVERSAL_DATA_FOR_REHYDRATION__"
PROFILE_WAIT_MS = 20000
TAB_OR_CAPTCHA_WAIT_S = 15
CAPTCHA_WAIT_S = 120
IDLE_SCROLLS_TO_STOP = 3


def log(message: str) -> None:
    print(f"[scraper] {message}", file=sys.stderr, flush=True)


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


def _visible_repost_tab(page: Page):
    candidates = [page.locator(sel).first for sel in REPOST_TAB_SELECTORS]
    candidates += [
        page.get_by_role("tab", name=re.compile(r"repost", re.I)).first,
        page.get_by_text(re.compile(r"^\s*Reposts?\s*$", re.I)).first,
    ]
    for loc in candidates:
        try:
            if loc.is_visible():
                return loc
        except Exception:
            continue
    return None


def wait_tab_or_captcha(page: Page, headful: bool):
    """Ждём вкладку «Репосты». Капча по дороге — решаем (в окне) или сдаёмся.

    Возвращает (вкладка | None, капча_не_решена: bool).
    """
    deadline = time.monotonic() + TAB_OR_CAPTCHA_WAIT_S
    while time.monotonic() < deadline:
        if detect_captcha(page):
            if not wait_out_captcha(page, headful):
                return None, True
            deadline = time.monotonic() + TAB_OR_CAPTCHA_WAIT_S
        tab = _visible_repost_tab(page)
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
) -> ScrapeResult:
    started = time.monotonic()

    def done(status, user=None, posts=(), error=None, dropped=0) -> ScrapeResult:
        took = int((time.monotonic() - started) * 1000)
        log(f"{status} за {took} мс" + (f" ({error})" if error else ""))
        return ScrapeResult(status, user, list(posts), took, error, dropped)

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
                return _scrape(context, nick, count, headful, media_root, dump_raw, started, timeout_s, done)
            finally:
                context.close()
    except Exception as exc:  # noqa: BLE001 — наружу только ScrapeResult
        return done("error", error=f"{type(exc).__name__}: {exc}")


def _scrape(context, nick, count, headful, media_root, dump_raw, started, timeout_s, done) -> ScrapeResult:
    deadline = started + timeout_s
    page = context.new_page()
    responses: list[Response] = []
    page.on("response", lambda r: responses.append(r) if REPOST_API in r.url else None)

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
    if profile.status == "not_found":
        return done("not_found", error=f"status_code_{profile.status_code}")
    if profile.status == "private":
        return done("private", profile.user, error="account_private")

    tab, captcha_left = wait_tab_or_captcha(page, headful)
    if captcha_left:
        return done("captcha", profile.user, error="captcha")
    if tab is None:
        if profile.status == "unknown":
            return done("error", error="profile_unrecognized")
        return done("private", profile.user, error="reposts_hidden")

    tab.click()
    log("вкладка «Репосты» открыта")
    # Время, потраченное человеком на капчу в окне, не съедает время на прокрутку.
    deadline = max(deadline, time.monotonic() + 20)

    posts: list[Post] = []
    seen_responses = 0
    has_more = True
    idle = 0
    while time.monotonic() < deadline:
        page.wait_for_timeout(1200)
        if detect_captcha(page) and not wait_out_captcha(page, headful):
            break
        new = responses[seen_responses:]
        seen_responses = len(responses)
        for response in new:
            try:
                payload = response.json()
            except Exception:
                continue
            if dump_raw:
                n = len(list(dump_raw.glob("item_list_*.json"))) + 1
                (dump_raw / f"item_list_{n}.json").write_text(json.dumps(payload, ensure_ascii=False))
            page_posts, has_more = parse_item_list(payload)
            posts = merge_posts(posts, page_posts, count)
        log(f"собрано {len(posts)}, ответов {seen_responses}, hasMore={has_more}")
        if len(posts) >= count or (seen_responses > 0 and not has_more):
            break
        idle = idle + 1 if not new else 0
        if idle >= IDLE_SCROLLS_TO_STOP and seen_responses > 0:
            break
        page.mouse.wheel(0, 4000)

    timed_out = time.monotonic() >= deadline
    if seen_responses == 0:
        if detect_captcha(page):
            return done("captcha", profile.user, error="captcha")
        return done("error", profile.user, error="timeout" if timed_out else "no_repost_responses")
    if not posts:
        return done("empty", profile.user)

    def fetch(url: str) -> bytes | None:
        resp = context.request.get(url, timeout=15000)
        return resp.body() if resp.ok else None

    kept: list[Post] = []
    dropped = 0
    for post in posts:
        result = attach_photo_media(post, fetch, media_root)
        if result is None:
            dropped += 1
        else:
            kept.append(result)
    if not kept:
        return done("empty", profile.user, error="all_photo_downloads_failed", dropped=dropped)
    return done("ok", profile.user, kept, dropped=dropped)
