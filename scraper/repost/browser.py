"""Сбор репостов и лайков через настоящий Chromium: подписи запросов делает сама страница TikTok."""

from __future__ import annotations

import json
import re
import sys
import threading
import time
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

try:
    import fcntl
except ImportError:  # Windows: без очереди к профилю
    fcntl = None

from playwright.sync_api import Page, Response, sync_playwright

from . import apify
from .media import attach_photo_media
from .models import Post, ScrapeResult, UserInfo, combine_sources, normalize_username
from .parse import classify_profile_html, merge_posts, parse_item_list
from .session import hidden_tab_status, is_logged_in, parse_cookie_file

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
# Сколько ждать, пока профиль браузера освободит другой поиск (или окно входа).
PROFILE_LOCK_WAIT_S = 180
PROFILE_DATA_SELECTOR = "script#__UNIVERSAL_DATA_FOR_REHYDRATION__"
PROFILE_DATA_READY = "s => { try { return !!JSON.parse(document.querySelector(s).textContent) } catch { return false } }"
PROFILE_WAIT_MS = 20000
TAB_OR_CAPTCHA_WAIT_S = 15
CAPTCHA_WAIT_S = 120
IDLE_SCROLLS_TO_STOP = 3
TAB_BUDGET_S = 40
# Вход по QR из приложения TikTok: без кодов из SMS и почты, на которые TikTok ставит лимит попыток.
LOGIN_URL = "https://www.tiktok.com/login/qrcode"
LOGIN_WAIT_S = 600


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


def _open_profile(pw, headful: bool):
    BROWSER_PROFILE_DIR.mkdir(parents=True, exist_ok=True)
    return pw.chromium.launch_persistent_context(
        str(BROWSER_PROFILE_DIR),
        # Тот же полный Chromium и без окна: у headless shell другое шифрование cookies,
        # и он стирал бы вход и решённую капчу, сохранённые окном (и наоборот).
        channel="chromium",
        headless=not headful,
        locale="en-US",
        user_agent=USER_AGENT,
        viewport={"width": 1280, "height": 900},
    )


@contextmanager
def _profile_lock(wait_s: float = PROFILE_LOCK_WAIT_S):
    """Очередь к профилю браузера: второй Chromium с тем же профилем не запускается.

    Замок держит процесс, поэтому после падения или SIGKILL он снимается сам.
    """
    BROWSER_PROFILE_DIR.parent.mkdir(parents=True, exist_ok=True)
    with open(BROWSER_PROFILE_DIR.with_suffix(".lock"), "w") as handle:
        if fcntl:
            deadline = time.monotonic() + wait_s
            waiting = False
            while True:
                try:
                    fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    break
                except BlockingIOError:
                    if time.monotonic() >= deadline:
                        raise TimeoutError("browser_busy") from None
                    if not waiting:
                        waiting = True
                        log("браузер занят другим поиском, жду очереди")
                    time.sleep(0.2)
        yield


@contextmanager
def _browser(pw, headful: bool):
    """Браузер скрапера в порядке очереди."""
    with _profile_lock():
        context = _open_profile(pw, headful)
        try:
            yield context
        finally:
            try:
                context.close()
            except Exception:  # noqa: BLE001 — браузер уже закрыт
                pass


def _logged_in(context) -> bool:
    return is_logged_in(context.cookies("https://www.tiktok.com"))


def check_login() -> bool:
    """Есть ли вход в TikTok в профиле браузера скрапера (без захода на сайт)."""
    with sync_playwright() as pw:
        with _browser(pw, headful=False) as context:
            return _logged_in(context)


def import_cookies(path: Path) -> bool:
    """Перенести вход из обычного браузера: файл экспорта cookies → профиль браузера скрапера."""
    return _store_cookies(parse_cookie_file(path.read_text(encoding="utf-8")))


def _clipboard() -> str:
    import subprocess

    return subprocess.run(["pbpaste"], capture_output=True, text=True, check=False).stdout


def import_clipboard(wait_s: int = 300) -> bool:
    """Ждать, пока в буфер обмена попадёт экспорт cookies TikTok, и перенести его. На диск не пишет."""
    log("жду cookies в буфере обмена: Chrome → вкладка tiktok.com → Cookie-Editor → Export → JSON")
    start = _clipboard()
    deadline = time.monotonic() + wait_s
    last_error = ""
    while time.monotonic() < deadline:
        text = _clipboard()
        if text.strip() and text != start:
            try:
                cookies = parse_cookie_file(text)
            except ValueError as exc:
                if str(exc) != last_error:
                    last_error = str(exc)
                    log(f"в буфере не то: {exc}")
            else:
                ok = _store_cookies(cookies)
                # Не оставлять вход в аккаунт в буфере обмена.
                import subprocess

                subprocess.run(["pbcopy"], input="", text=True, check=False)
                return ok
            start = text
        time.sleep(1)
    log("cookies так и не появились в буфере обмена")
    return False


def _store_cookies(cookies: list[dict]) -> bool:
    # Cookie без срока Chromium стирает при закрытии — вход пропал бы после первого запуска.
    keep_until = int(time.time()) + 90 * 24 * 3600
    cookies = [{**c, "expires": keep_until} if c.get("expires", -1) <= 0 else c for c in cookies]
    with sync_playwright() as pw:
        with _browser(pw, headful=False) as context:
            context.add_cookies(cookies)
            ok = _logged_in(context)
    log(f"перенесено cookies tiktok.com: {len(cookies)}; вход {'есть' if ok else 'не найден (в файле нет sessionid)'}")
    return ok


def login(wait_s: int = LOGIN_WAIT_S) -> bool:
    """Открыть окно входа TikTok и ждать, пока человек войдёт сам. Пароли скрапер не хранит."""
    with sync_playwright() as pw:
        with _browser(pw, headful=True) as context:
            if _logged_in(context):
                log("вход в TikTok уже есть")
                return True
            page = context.new_page()
            page.goto(LOGIN_URL, wait_until="domcontentloaded", timeout=60000)
            log(f"отсканируйте QR в окне приложением TikTok: профиль → ☰ → сканер (жду до {wait_s // 60} мин)")
            deadline = time.monotonic() + wait_s
            try:
                while time.monotonic() < deadline and not page.is_closed():
                    if _logged_in(context):
                        # Даём TikTok дописать остальные cookies сессии на диск.
                        page.wait_for_timeout(3000)
                        log("вход выполнен, профиль браузера сохранён")
                        return True
                    page.wait_for_timeout(1000)
            except Exception:  # noqa: BLE001 — окно закрыли руками
                pass
            log("вход не выполнен")
            return False


def scrape_reposts(
    username: str,
    count: int = 30,
    headful: bool = False,
    media_root: Path = DEFAULT_MEDIA_ROOT,
    dump_raw: Path | None = None,
    timeout_s: int = 120,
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
        with sync_playwright() as pw:
            with _browser(pw, headful) as context:
                seen = _browse(context, nick, count, headful, dump_raw, timeout_s, done, sources)
            if isinstance(seen, ScrapeResult):
                return seen
            # Браузер уже свободен для следующего ника: Apify работает минутами и без него.
            return _finish(pw, seen, media_root, done, sources)
    except Exception as exc:  # noqa: BLE001 — наружу только ScrapeResult
        return done("error", error=f"{type(exc).__name__}: {exc}")


@dataclass
class _Browsed:
    """Что собрал браузер; репосты ещё может дособирать Apify."""

    user: UserInfo | None
    statuses: dict[str, str]
    errors: list[str]
    collected: list[Post]
    reposts_job: Callable[[], apify.ApifyResult] | None
    cookies: list


def _browse(context, nick, count, headful, dump_raw, timeout_s, done, sources) -> ScrapeResult | _Browsed:
    deadline = time.monotonic() + timeout_s
    logged_in = _logged_in(context)
    apify_token = apify.load_token() if "reposts" in sources else None
    if apify_token:
        log(f"репосты: через Apify ({apify.load_actor()})")
    log("вход в TikTok: есть" if logged_in else "вход в TikTok: нет" + ("" if apify_token else " (чужие репосты не будут видны: APIFY_TOKEN в .env или --login)"))
    page = context.new_page()
    responses: list[Response] = []
    page.on("response", lambda r: responses.append(r) if any(api in r.url for api in ALL_API) else None)

    log(f"открываю профиль @{nick}")
    page.goto(f"https://www.tiktok.com/@{nick}", wait_until="domcontentloaded", timeout=timeout_s * 1000)
    # Первым приходит WAF-заглушка «Please wait…»: её JS проходит проверку и
    # перезагружает страницу. Ждём, пока появятся данные настоящего профиля.
    try:
        page.wait_for_selector(PROFILE_DATA_SELECTOR, state="attached", timeout=PROFILE_WAIT_MS)
        # Тег появляется раньше, чем догрузится его содержимое: ждём целый JSON.
        page.wait_for_function(PROFILE_DATA_READY, arg=PROFILE_DATA_SELECTOR, timeout=PROFILE_WAIT_MS)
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

    # Репосты TikTok нашему браузеру не отдаёт — их собирает Apify, параллельно со вкладками.
    reposts_job = _start_apify(nick, apify.repost_count(count)) if apify_token else None
    tab_sources = [s for s in sources if not (reposts_job and s == "reposts")]

    statuses: dict[str, str] = {}
    errors: list[str] = []
    collected: list[Post] = []
    for i, source in enumerate(tab_sources):
        # Первая вкладка ждёт загрузку профиля, следующие уже на странице.
        status, posts, error = _collect_tab(
            page,
            responses,
            source,
            count,
            headful,
            dump_raw,
            wait_s=TAB_OR_CAPTCHA_WAIT_S if i == 0 else 5,
            logged_in=logged_in,
            deadline=deadline,
        )
        if profile.status == "unknown" and error == "tab_missing":
            # Страница не похожа на профиль: про приватность судить нельзя.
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

    return _Browsed(profile.user, statuses, errors, collected, reposts_job, context.cookies())


def _finish(pw, seen: _Browsed, media_root: Path, done, sources) -> ScrapeResult:
    """Дождаться Apify и скачать фото. Браузер здесь не нужен."""
    statuses, errors, collected = dict(seen.statuses), list(seen.errors), seen.collected
    if seen.reposts_job:
        result = seen.reposts_job()
        statuses["reposts"] = result.status
        if result.error:
            errors.append(f"reposts:{result.error}")
        log(f"reposts (Apify): {result.status}, постов {len(result.posts)}")
        # Репосты — первыми: это главное в игре.
        ids = {p.id for p in result.posts}
        collected = result.posts + [p for p in collected if p.id not in ids]
    statuses = {s: statuses[s] for s in sources if s in statuses}

    overall = combine_sources(statuses)
    error = ", ".join(errors) or None
    if overall != "ok":
        return done(overall, seen.user, error=error, sources=statuses)

    kept: list[Post] = []
    dropped = 0
    # Те же cookies и заголовки, что были у браузера.
    http = pw.request.new_context(
        user_agent=USER_AGENT,
        extra_http_headers={"Accept-Language": "en-US"},
        storage_state={"cookies": seen.cookies, "origins": []},
    )

    def fetch(url: str) -> bytes | None:
        resp = http.get(url, timeout=15000)
        return resp.body() if resp.ok else None

    try:
        for post in collected:
            result = attach_photo_media(post, fetch, media_root)
            if result is None:
                dropped += 1
            else:
                kept.append(result)
    finally:
        http.dispose()
    if not kept:
        return done("empty", seen.user, error="all_photo_downloads_failed", dropped=dropped, sources=statuses)
    return done("ok", seen.user, kept, error=error, dropped=dropped, sources=statuses)


def _start_apify(nick: str, count: int):
    """Запустить Apify в фоне; вернуть функцию, которая дождётся итога."""
    box: list[apify.ApifyResult] = []
    token = apify.load_token() or ""
    actor = apify.load_actor()

    def work():
        try:
            box.append(apify.fetch_reposts(nick, count, token=token, actor=actor))
        except Exception as exc:  # noqa: BLE001 — наружу только статус
            box.append(apify.ApifyResult("error", [], f"apify: {type(exc).__name__}: {exc}"))

    thread = threading.Thread(target=work, name="apify-reposts", daemon=True)
    thread.start()

    def wait() -> apify.ApifyResult:
        thread.join(apify.RUN_TIMEOUT_S + 40)
        return box[0] if box else apify.ApifyResult("error", [], "apify_timeout")

    return wait


def _collect_tab(
    page: Page,
    responses: list,
    source: str,
    count: int,
    headful: bool,
    dump_raw,
    wait_s: float,
    logged_in: bool,
    deadline: float,
):
    """Открыть вкладку и прокрутить её. Возвращает (статус, посты, ошибка)."""
    spec = SOURCES[source]
    tab, captcha_left = wait_tab_or_captcha(page, headful, source, wait_s)
    if captcha_left:
        return "captcha", [], "captcha"
    if tab is None:
        # Вкладку не показывают: скрыта настройками приватности, а репосты — ещё и гостю.
        return hidden_tab_status(source, logged_in), [], "tab_missing"

    start_index = len(responses)
    tab.click()
    log(f"вкладка {source} открыта")
    # Не дольше общего тайм-аута, но хоть немного на каждую вкладку.
    tab_deadline = max(min(time.monotonic() + TAB_BUDGET_S, deadline), time.monotonic() + 10)

    def mine(r) -> bool:
        return any(api in r.url for api in spec["api"])

    posts: list[Post] = []
    seen = start_index
    got = 0
    # Ответ 200 с пустым телом: так TikTok отдаёт скрытую вкладку.
    blank = 0
    has_more = True
    idle = 0
    while time.monotonic() < tab_deadline:
        page.wait_for_timeout(1200)
        if detect_captcha(page):
            if not wait_out_captcha(page, headful):
                return "captcha", posts, "captcha"
            # Время на капчу ушло у человека, не у вкладки.
            tab_deadline = time.monotonic() + TAB_BUDGET_S
        new = [r for r in responses[seen:] if mine(r)]
        seen = len(responses)
        for response in new:
            try:
                payload = response.json()
            except Exception:
                blank += 1
                continue
            if not isinstance(payload, dict):
                blank += 1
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
        # Вкладка открылась, а данных нет: ответы пустые или их нет совсем.
        if got == 0 and (blank > 0 or idle >= IDLE_SCROLLS_TO_STOP + 2):
            break
        page.mouse.wheel(0, 4000)

    if got == 0:
        if detect_captcha(page):
            return "captcha", [], "captcha"
        if blank > 0:
            return hidden_tab_status(source, logged_in), [], "blank_response"
        if source == "likes":
            # Закрытые лайки TikTok показывает заглушкой без запроса к API.
            return "private", [], "no_responses"
        return "error", [], "no_responses"
    if not posts:
        return "empty", [], None
    return "ok", posts, None
