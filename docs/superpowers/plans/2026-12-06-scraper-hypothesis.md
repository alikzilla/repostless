# Скрапер репостов: проверка гипотезы — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Python-скрипт, который по TikTok-нику возвращает JSON с последними репостами (видео и фото-посты, у фото-постов картинки и музыка скачаны на диск), плюс прогон на никах друзей, который отвечает на вопрос «работает ли это вообще».

**Architecture:** Чистые функции (нормализация ника, разбор профиля, разбор `item_list`, скачивание медиа через подставляемый fetch) покрыты тестами на фикстурах. Тонкий слой Playwright открывает профиль в Chromium, переходит на вкладку «Репосты», прокручивает и перехватывает ответы `/api/repost/item_list`. CLI печатает один JSON-объект в stdout, ровно в том формате, который позже будет читать Node-сервер.

**Tech Stack:** Python 3.12, uv, Playwright (Chromium), pytest.

**Spec:** `docs/superpowers/specs/2026-12-06-repost-guessr-design.md` (разделы «Скрапер», «Фото-посты», «План MVP» → шаг 1)

## Global Constraints

- Окружение только через `uv`. Зависимости: `playwright`, dev — `pytest`. Других нет.
- Запуск: `cd scraper && uv run scrape.py --user <ник> --count 30 [--headful]`.
- stdout — ровно один JSON-объект (`ensure_ascii=False`), всё остальное — в stderr.
- `status` ∈ `ok | private | not_found | empty | captcha | error`. Ключи верхнего уровня: `status`, `user`, `videos`, `tookMs`, `error`.
- Ключи поста: `id`, `type` (`video|photo`), `images`, `audio`, `authorUniqueId`, `authorNickname`, `authorAvatar`, `desc`, `musicTitle`, `cover`, `createTime`, `stats{likes,comments,saves,shares}`. `images` и `audio` — пути относительно media root, только у фото (у видео `[]` и `null`).
- По умолчанию 30 репостов, от новых к старым. Общий таймаут на ник 60 с.
- Медиа фото-постов: `<media_root>/media/<id>/1.jpg, 2.jpg…`, `audio.mp3`. Media root по умолчанию `<repo>/data/cache`.
- Фото-пост, у которого не скачалась хотя бы одна картинка, выкидывается. Без музыки остаётся (`audio: null`).
- Закрытый аккаунт и скрытая вкладка дают `status: "private"`, `error`: `"account_private"` или `"reposts_hidden"`.
- Контекст браузера: `locale="en-US"`, чтобы тексты вкладок были стабильными.

## Review Focus

1. Ник введён как `@Nick `, `NICK` или ссылка `https://www.tiktok.com/@nick?lang=ru` → везде нормализуется в `nick` (тест в Task 1).
2. Репостов меньше, чем `--count` → прокрутка останавливается по `hasMore: false`, без бесконечного скролла до таймаута (тест `merge`/стоп-условия в Task 2, живая проверка в Task 4).
3. Одни и те же посты приходят в двух страницах ответа → дубли по `id` убираются, порядок сохраняется (тест в Task 2).
4. Вкладка «Репосты» не найдена или ответы `item_list` не пришли (TikTok поменял вёрстку) → `status: "error"` с понятным `error` за ≤60 с, а не зависание (Task 4).
5. У фото-поста одна картинка не скачалась → пост выкинут, остальные посты целы, процесс не падает (тест в Task 3).

---

### Task 1: Каркас, модели и нормализация ника

**Files:**
- Create: `.gitignore`, `scraper/pyproject.toml`, `scraper/repost/__init__.py`, `scraper/repost/models.py`
- Test: `scraper/tests/test_models.py`

**Interfaces:**
- Produces:
  - `normalize_username(raw: str) -> str`
  - `@dataclass Stats(likes: int, comments: int, saves: int, shares: int)`
  - `@dataclass UserInfo(unique_id: str, nickname: str, avatar: str)` → `to_dict()` с ключами `uniqueId, nickname, avatar`
  - `@dataclass Post(id, type: Literal["video","photo"], author_unique_id, author_nickname, author_avatar, desc, music_title, cover, create_time: int, stats: Stats, image_urls: list[str] = [], music_url: str = "", images: list[str] = [], audio: str | None = None)` → `to_dict()` по ключам из Global Constraints. `image_urls` и `music_url` — внутренние исходные ссылки, в `to_dict` не попадают.
  - `@dataclass ScrapeResult(status, user: UserInfo | None, posts: list[Post], took_ms: int, error: str | None, dropped: int = 0)` → `to_dict()`, посты под ключом `videos`; `dropped` (сколько фото-постов выкинуто) в `to_dict` не выводится.

- [ ] **Step 1: Завести репозиторий и окружение**

`git init` в корне проекта. `.gitignore`: `node_modules/`, `data/`, `.superpowers/brainstorm/`, `scraper/.venv/`, `scraper/out/`, `__pycache__/`, `.DS_Store`. `cd scraper && uv init --app --python 3.12 --name repost-scraper`, удалить сгенерированный `main.py`/`hello.py`, `uv add playwright`, `uv add --dev pytest`, `uv run playwright install chromium`.

- [ ] **Step 2: Написать падающие тесты**

```python
import pytest
from repost.models import normalize_username, Post, Stats, ScrapeResult, UserInfo

@pytest.mark.parametrize("raw", ["nick", "@nick", " @Nick ", "NICK",
    "https://www.tiktok.com/@nick", "https://www.tiktok.com/@Nick?lang=ru", "tiktok.com/@nick/"])
def test_normalize_username(raw):
    assert normalize_username(raw) == "nick"

def test_normalize_username_rejects_empty():
    with pytest.raises(ValueError):
        normalize_username(" @ ")

def test_photo_post_to_dict_hides_source_urls():
    p = Post(id="1", type="photo", author_unique_id="a", author_nickname="A", author_avatar="av",
             desc="d", music_title="m", cover="c", create_time=10, stats=Stats(1, 2, 3, 4),
             image_urls=["http://x/1"], music_url="http://x/m", images=["media/1/1.jpg"], audio="media/1/audio.mp3")
    d = p.to_dict()
    assert d == {"id": "1", "type": "photo", "images": ["media/1/1.jpg"], "audio": "media/1/audio.mp3",
                 "authorUniqueId": "a", "authorNickname": "A", "authorAvatar": "av", "desc": "d",
                 "musicTitle": "m", "cover": "c", "createTime": 10,
                 "stats": {"likes": 1, "comments": 2, "saves": 3, "shares": 4}}

def test_result_to_dict():
    r = ScrapeResult(status="private", user=UserInfo("n", "N", "av"), posts=[], took_ms=5, error="account_private")
    assert r.to_dict() == {"status": "private", "user": {"uniqueId": "n", "nickname": "N", "avatar": "av"},
                           "videos": [], "tookMs": 5, "error": "account_private"}
```

- [ ] **Step 3: Убедиться, что падают**

Run: `cd scraper && uv run pytest tests/test_models.py -v`
Expected: FAIL, `ModuleNotFoundError: repost.models`

- [ ] **Step 4: Реализовать `scraper/repost/models.py`**

Нормализация: обрезать пробелы; если есть `tiktok.com/@`, взять сегмент после `@` до `/`, `?` или `#`; срезать ведущий `@`; lower; пустой результат → `ValueError`. Списки по умолчанию через `field(default_factory=list)`.

- [ ] **Step 5: Тесты зелёные**

Run: `cd scraper && uv run pytest -v` → PASS

- [ ] **Step 6: Commit**

```bash
git add .gitignore docs scraper/pyproject.toml scraper/uv.lock scraper/.python-version scraper/repost scraper/tests
git commit -m "feat(scraper): каркас, модели и нормализация ника"
```

---

### Task 2: Разбор профиля и ответа `item_list`

**Files:**
- Create: `scraper/repost/parse.py`, `scraper/tests/fixtures/item_list_page1.json`, `scraper/tests/fixtures/item_list_page2.json`, `scraper/tests/fixtures/profile_public.html`, `scraper/tests/fixtures/profile_private.html`, `scraper/tests/fixtures/profile_missing.html`
- Test: `scraper/tests/test_parse.py`

**Interfaces:**
- Consumes: `Post`, `Stats`, `UserInfo` (Task 1)
- Produces:
  - `parse_item_list(payload: dict) -> tuple[list[Post], bool]`: посты страницы и `hasMore`
  - `merge_posts(existing: list[Post], new: list[Post], limit: int) -> list[Post]`: дедуп по `id`, порядок первого появления, обрезка до `limit`
  - `@dataclass ProfileInfo(status: Literal["public","private","not_found","unknown"], user: UserInfo | None, sec_uid: str | None, status_code: int | None)`
  - `classify_profile_html(html: str) -> ProfileInfo`

Синтетические фикстуры повторяют известную форму ответа TikTok. В Task 4 их дополнят настоящие ответы.

- `item_list_page1.json`: `{"statusCode":0,"hasMore":true,"cursor":"2","itemList":[V1, P1]}`, где
  - `V1` = `{"id":"v1","desc":"видео","createTime":100,"author":{"uniqueId":"auth1","nickname":"Автор","avatarThumb":"https://a/1.jpg"},"music":{"title":"трек","playUrl":"https://m/1.mp3"},"video":{"cover":"https://c/v1.jpg"},"stats":{"diggCount":1200,"commentCount":30,"collectCount":"40","shareCount":5}}` — `collectCount` нарочно строкой;
  - `P1` = `{"id":"p1","desc":"фото","createTime":90,"author":{...},"music":{"title":"звук","playUrl":"https://m/2.mp3"},"imagePost":{"images":[{"imageURL":{"urlList":["https://i/1a.jpg","https://i/1b.jpg"]}},{"imageURL":{"urlList":["https://i/2a.jpg"]}}],"cover":{"imageURL":{"urlList":["https://c/p1.jpg"]}}},"statsV2":{"diggCount":"7","commentCount":"1","collectCount":"0","shareCount":"2"}}` — нет `stats`, только `statsV2` строками.
- `item_list_page2.json`: `{"statusCode":0,"hasMore":false,"itemList":[P1, V2]}`, где `V2` — видео `id:"v2"`, `createTime:80`.
- `profile_*.html`: минимальная страница со `<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">`, где `__DEFAULT_SCOPE__["webapp.user-detail"]` = `{"statusCode":0,"userInfo":{"user":{"uniqueId":"nick","nickname":"Ник","avatarThumb":"https://a/n.jpg","secUid":"SEC","privateAccount":false}}}`; в private то же с `privateAccount:true`; в missing — `{"statusCode":10221}` без `userInfo`.

- [ ] **Step 1: Написать падающие тесты**

```python
import json
from pathlib import Path
from repost.parse import parse_item_list, merge_posts, classify_profile_html

F = Path(__file__).parent / "fixtures"
load = lambda n: json.loads((F / n).read_text())

def test_video_item():
    posts, has_more = parse_item_list(load("item_list_page1.json"))
    v = posts[0]
    assert has_more is True
    assert (v.id, v.type, v.cover, v.create_time) == ("v1", "video", "https://c/v1.jpg", 100)
    assert (v.author_unique_id, v.author_avatar, v.music_title) == ("auth1", "https://a/1.jpg", "трек")
    assert v.stats.__dict__ == {"likes": 1200, "comments": 30, "saves": 40, "shares": 5}
    assert v.image_urls == []

def test_photo_item_uses_first_url_and_statsv2():
    p = parse_item_list(load("item_list_page1.json"))[0][1]
    assert p.type == "photo"
    assert p.image_urls == ["https://i/1a.jpg", "https://i/2a.jpg"]
    assert p.cover == "https://c/p1.jpg"
    assert p.music_url == "https://m/2.mp3"
    assert p.stats.__dict__ == {"likes": 7, "comments": 1, "saves": 0, "shares": 2}

def test_merge_dedupes_and_limits():
    a, _ = parse_item_list(load("item_list_page1.json"))
    b, more = parse_item_list(load("item_list_page2.json"))
    assert more is False
    assert [p.id for p in merge_posts(a, b, 30)] == ["v1", "p1", "v2"]
    assert [p.id for p in merge_posts(a, b, 2)] == ["v1", "p1"]

def test_item_without_id_is_skipped():
    posts, _ = parse_item_list({"hasMore": False, "itemList": [{"desc": "x"}]})
    assert posts == []

def test_profile_public():
    info = classify_profile_html((F / "profile_public.html").read_text())
    assert (info.status, info.sec_uid, info.user.unique_id, info.user.nickname) == ("public", "SEC", "nick", "Ник")

def test_profile_private():
    assert classify_profile_html((F / "profile_private.html").read_text()).status == "private"

def test_profile_missing():
    info = classify_profile_html((F / "profile_missing.html").read_text())
    assert (info.status, info.status_code) == ("not_found", 10221)

def test_profile_without_script_is_unknown():
    assert classify_profile_html("<html></html>").status == "unknown"
```

- [ ] **Step 2: Убедиться, что падают** — `uv run pytest tests/test_parse.py -v` → FAIL (import)

- [ ] **Step 3: Реализовать `scraper/repost/parse.py`**

Тип поста: `photo`, если у item есть `imagePost.images`, иначе `video`. Счётчики: из `stats`, недостающее — из `statsV2`, всё через `int()`, отсутствующее = 0. Cover видео: `video.cover`, фото: `imagePost.cover.imageURL.urlList[0]`. Профиль: найти скрипт регуляркой по `id="__UNIVERSAL_DATA_FOR_REHYDRATION__"`, `json.loads`. Нет скрипта или битый JSON → `unknown`. `statusCode != 0` или нет `userInfo.user` → `not_found`. `privateAccount` → `private`. Иначе `public`.

- [ ] **Step 4: Тесты зелёные** — `uv run pytest -v` → PASS

- [ ] **Step 5: Commit** — `git add scraper && git commit -m "feat(scraper): разбор профиля и item_list"`

---

### Task 3: Скачивание медиа фото-постов

**Files:**
- Create: `scraper/repost/media.py`
- Test: `scraper/tests/test_media.py`

**Interfaces:**
- Consumes: `Post` (Task 1)
- Produces:
  - `Fetch = Callable[[str], bytes | None]` (None или исключение = не скачалось)
  - `attach_photo_media(post: Post, fetch: Fetch, media_root: Path) -> Post | None`: для `video` возвращает пост без изменений; для `photo` пишет `media/<id>/<n>.jpg` (с 1) и `audio.mp3`, возвращает копию с `images`/`audio`, заполненными относительными путями; хоть одна картинка не скачалась → удаляет `media/<id>/` и возвращает `None`.

- [ ] **Step 1: Написать падающие тесты**

```python
from repost.media import attach_photo_media
# make_photo(id, image_urls, music_url) и make_video(id) — хелперы в тесте, собирают Post

def test_photo_media_written(tmp_path):
    files = {"https://i/1": b"A", "https://i/2": b"B", "https://m/1": b"M"}
    out = attach_photo_media(make_photo("p1", ["https://i/1", "https://i/2"], "https://m/1"), files.get, tmp_path)
    assert out.images == ["media/p1/1.jpg", "media/p1/2.jpg"]
    assert out.audio == "media/p1/audio.mp3"
    assert (tmp_path / "media/p1/2.jpg").read_bytes() == b"B"

def test_missing_audio_keeps_post(tmp_path):
    out = attach_photo_media(make_photo("p1", ["https://i/1"], "https://m/x"), {"https://i/1": b"A"}.get, tmp_path)
    assert out.audio is None and out.images == ["media/p1/1.jpg"]

def test_failed_image_drops_post_and_cleans_up(tmp_path):
    out = attach_photo_media(make_photo("p1", ["https://i/1", "https://i/2"], ""), {"https://i/1": b"A"}.get, tmp_path)
    assert out is None
    assert not (tmp_path / "media/p1").exists()

def test_fetch_exception_counts_as_failure(tmp_path):
    def boom(url): raise TimeoutError
    assert attach_photo_media(make_photo("p1", ["https://i/1"], ""), boom, tmp_path) is None

def test_video_untouched(tmp_path):
    v = make_video("v1")
    assert attach_photo_media(v, lambda u: None, tmp_path) is v
```

- [ ] **Step 2: Убедиться, что падают** — `uv run pytest tests/test_media.py -v` → FAIL

- [ ] **Step 3: Реализовать `scraper/repost/media.py`** — `dataclasses.replace` для копии, `shutil.rmtree` при неудаче, пустой `music_url` = без аудио.

- [ ] **Step 4: Тесты зелёные** — `uv run pytest -v` → PASS

- [ ] **Step 5: Commit** — `git add scraper && git commit -m "feat(scraper): скачивание картинок и музыки фото-постов"`

---

### Task 4: Браузерный сбор и CLI (живой)

**Files:**
- Create: `scraper/repost/browser.py`, `scraper/scrape.py`
- Create (после живого прогона): `scraper/tests/fixtures/real_item_list.json`, `scraper/tests/fixtures/real_profile.html`
- Modify: `scraper/tests/test_parse.py` (тест на настоящей фикстуре)

**Interfaces:**
- Consumes: `normalize_username`, `ScrapeResult`, `UserInfo` (Task 1); `classify_profile_html`, `parse_item_list`, `merge_posts` (Task 2); `attach_photo_media` (Task 3)
- Produces:
  - `scrape_reposts(username: str, count: int = 30, headful: bool = False, media_root: Path = DEFAULT_MEDIA_ROOT, dump_raw: Path | None = None, timeout_s: int = 60) -> ScrapeResult` — никогда не бросает исключений, любая ошибка превращается в `status: "error"`
  - `DEFAULT_MEDIA_ROOT = Path(__file__).resolve().parents[2] / "data" / "cache"`
  - CLI `scrape.py`: `--user` (обязательный), `--count` (30), `--headful`, `--media-root`, `--dump-raw DIR`; печатает `json.dumps(result.to_dict(), ensure_ascii=False)`, код выхода 0.

Порядок внутри `scrape_reposts`:

1. Нормализовать ник (`ValueError` → `error`, `"bad_username"`). Засечь время.
2. Chromium (`headless=not headful`), контекст `locale="en-US"`, обычный десктопный viewport. Подписаться на `page.on("response")` для URL с `/api/repost/item_list`: JSON каждого ответа складывать в список (и в `dump_raw/item_list_<n>.json`, если задан).
3. Открыть `https://www.tiktok.com/@<ник>`, взять HTML (в `dump_raw/profile.html`), `classify_profile_html`. `private` → `private`/`account_private`; `not_found` → `not_found`. При `unknown` проверить капчу.
4. Капча: `detect_captcha(page) -> bool` по списку селекторов (`[id*="captcha"]`, `[class*="captcha"]`, iframe с `captcha` в src — уточнить на живой странице). В headless → `captcha`. В headful — ждать, пока исчезнет, до 120 с, затем продолжить.
5. Найти вкладку «Reposts» (`[data-e2e="repost-tab"]` или роль `tab`/текст `Reposts`; точный селектор подобрать на живой странице и оставить оба варианта). Нет вкладки у публичного профиля → `private`/`reposts_hidden`. Кликнуть.
6. Цикл до дедлайна: собрать посты из новых ответов через `parse_item_list` + `merge_posts(…, count)`. Стоп, когда набрано `count`, последний ответ `hasMore: false` или 3 прокрутки подряд без новых ответов. Прокрутка — `mouse.wheel` / `End`, пауза ~1 с.
7. Ни одного ответа `item_list` после клика по вкладке → `error`, `"no_repost_responses"`. Ответы есть, постов 0 → `empty`.
8. Фото-посты прогнать через `attach_photo_media` с `fetch = lambda url: context.request.get(url, timeout=15000)` (ok → `.body()`, иначе None); `None` выкинуть и посчитать в `dropped`.
9. Вышли за `timeout_s` → `error`, `"timeout"`, если постов ещё не было, иначе `ok` с тем, что успели.
10. Всё остальное → `error` с текстом исключения. Логи шагов — в stderr.

- [ ] **Step 1: Реализовать `browser.py` и `scrape.py`** по порядку выше.

- [ ] **Step 2: Живой прогон на своём публичном аккаунте с репостами**

Run: `cd scraper && uv run scrape.py --user <свой_ник> --count 30 --dump-raw out/raw`
Expected: `status: "ok"`, в `videos` до 30 постов, оба типа; у фото — `images`, файлы лежат в `data/cache/media/<id>/`; `tookMs` < 60000. В `out/raw` — `profile.html` и `item_list_*.json`.

- [ ] **Step 3: Живые краевые прогоны**

- Несуществующий ник `--user zzqq_no_such_user_8812` → `not_found`.
- Заведомо закрытый аккаунт → `private`/`account_private`.
- Аккаунт с малым числом репостов → прокрутка останавливается по `hasMore: false` раньше 60 с.
- `--headful` → окно открывается, результат тот же.

Если форма настоящего ответа отличается от фикстур Task 2 (имена полей, вложенность), поправить `parse.py` и синтетические фикстуры так, чтобы они повторяли настоящую форму.

- [ ] **Step 4: Тест на настоящей фикстуре**

Скопировать одну страницу из `out/raw` в `tests/fixtures/real_item_list.json`, `profile.html` — в `real_profile.html`. Тест: `parse_item_list` даёт ≥1 пост, у каждого непустые `id`, `author_unique_id`, `cover`, `create_time > 0`; у каждого фото — непустой `image_urls`; `classify_profile_html` даёт `public`.

Run: `uv run pytest -v` → PASS

- [ ] **Step 5: Commit** — `git add scraper && git commit -m "feat(scraper): сбор репостов через Playwright и CLI"`

---

### Task 5: Прогон на друзьях — ответ на гипотезу

**Files:**
- Create: `scraper/check.py`
- Create: `docs/hypothesis-results.md`

**Interfaces:**
- Consumes: `scrape_reposts` (Task 4)
- Produces: `uv run check.py <ник> [<ник> …] [--headful]` — по очереди скрапит каждый ник, пишет полный JSON в `scraper/out/<ник>.json`, в конце печатает таблицу: ник, status, error, всего, видео, фото, фото выкинуто, tookMs.

«Фото выкинуто» — сколько фото-постов пришло от TikTok, но не прошло `attach_photo_media`. Берётся из `ScrapeResult.dropped` (Task 1), который заполняет `scrape_reposts` на шаге 8.

- [ ] **Step 1: Реализовать `check.py`**

- [ ] **Step 2: Прогон**

Run: `cd scraper && uv run check.py <ник1> <ник2> <ник3> <ник4>`
Expected: таблица по каждому нику. Открыть пару картинок из `data/cache/media/` и убедиться, что это настоящие картинки, а не HTML-заглушки.

- [ ] **Step 3: Записать итог в `docs/hypothesis-results.md`**

Дата; по каждому нику: статус, всего / видео / фото / выкинуто, время. Вывод по критериям спеки (шаг 1 плана MVP): приходят ли репосты со всеми полями; различаются ли закрытые и пустые аккаунты; распознаются и скачиваются ли фото-посты; сколько времени на ник. Отдельно — капчи, падения, всё неожиданное. Итоговое решение: идём дальше / возвращаемся к выбору подхода.

- [ ] **Step 4: Commit** — `git add scraper/check.py docs/hypothesis-results.md && git commit -m "feat(scraper): прогон гипотезы на никах друзей"`
