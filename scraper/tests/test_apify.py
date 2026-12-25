import io
import json
import urllib.error

import pytest

from repost import apify

# Строка датасета maximedupre/tiktok-reposts по документации актора (v2.0).
MAXIMEDUPRE_VIDEO = {
    "sourceProfile": "anya",
    "repostId": "7400000000000000001",
    "repostUrl": "https://www.tiktok.com/@cook/video/7400000000000000001",
    "caption": "суп за 5 минут",
    "createdAt": "2024-08-01T12:00:00.000Z",
    "originalCreator": {"username": "cook", "displayName": "Повар", "id": "1"},
    "media": {"cover": {"url": "https://p16/cover.jpg"}, "videoUrl": "https://v16/x.mp4", "durationSeconds": 12},
    "music": {"title": "оригинальный звук", "audioUrl": "https://sf16/a.mp3"},
    "engagement": {"playCount": 10, "likeCount": 5, "commentCount": 2, "shareCount": 1, "collectCount": 3},
}
MAXIMEDUPRE_PHOTO = {
    "repostId": "7400000000000000002",
    "caption": "карусель",
    "createdAt": "2024-08-02T00:00:00Z",
    "originalCreator": {"username": "artist", "displayName": "Художник"},
    "media": {
        "cover": {"url": "https://p16/c2.jpg"},
        "images": [{"position": 2, "url": "https://p16/2.jpg"}, {"position": 1, "url": "https://p16/1.jpg"}],
    },
    "music": {"title": "трек", "audioUrl": "https://sf16/b.mp3"},
    "engagement": {"likeCount": 7},
}
# Строка clockworks/tiktok-scraper (поля из его README).
CLOCKWORKS_VIDEO = {
    "id": "7400000000000000003",
    "text": "смешное видео",
    "createTime": 1722513600,
    "authorMeta": {"name": "funny", "nickName": "Смешной", "avatar": "https://p16/av.jpg"},
    "musicMeta": {"musicName": "song", "playUrl": "https://sf16/c.mp3"},
    "videoMeta": {"coverUrl": "https://p16/c3.jpg"},
    "diggCount": 100, "commentCount": 4, "shareCount": 2, "collectCount": 9,
}
CLOCKWORKS_SLIDES = {
    "id": "7400000000000000004",
    "text": "",
    "createTime": 1722513601,
    "authorMeta": {"name": "pics", "nickName": "Фото"},
    "isSlideshow": True,
    "slideshowImageLinks": [{"tiktokLink": "https://p16/s1.jpg"}, {"tiktokLink": "https://p16/s2.jpg"}],
    "videoMeta": {"coverUrl": "https://p16/c4.jpg"},
}


def test_maximedupre_video():
    post = apify.to_post(MAXIMEDUPRE_VIDEO)
    assert post.id == "7400000000000000001"
    assert post.type == "video"
    assert post.kind == "repost"
    # Автор — исходный создатель, а не тот, кто репостнул.
    assert (post.author_unique_id, post.author_nickname) == ("cook", "Повар")
    assert post.desc == "суп за 5 минут"
    assert post.cover == "https://p16/cover.jpg"
    assert post.music_title == "оригинальный звук"
    assert post.create_time == 1722513600
    assert post.stats.to_dict() == {"likes": 5, "comments": 2, "saves": 3, "shares": 1}


def test_maximedupre_photo_keeps_image_order():
    post = apify.to_post(MAXIMEDUPRE_PHOTO)
    assert post.type == "photo"
    assert post.image_urls == ["https://p16/1.jpg", "https://p16/2.jpg"]
    assert post.music_url == "https://sf16/b.mp3"
    assert post.stats.likes == 7 and post.stats.comments == 0


def test_clockworks_video_and_slideshow():
    video = apify.to_post(CLOCKWORKS_VIDEO)
    assert (video.id, video.type, video.author_unique_id, video.author_avatar) == (
        "7400000000000000003", "video", "funny", "https://p16/av.jpg")
    assert video.stats.likes == 100 and video.cover == "https://p16/c3.jpg"
    slides = apify.to_post(CLOCKWORKS_SLIDES)
    assert slides.type == "photo" and slides.image_urls == ["https://p16/s1.jpg", "https://p16/s2.jpg"]


def test_item_without_id_is_skipped():
    assert apify.to_post({"caption": "x"}) is None


@pytest.mark.parametrize("code,status", [
    ("PROFILE_PRIVATE", "private"),
    ("NOT_FOUND", "not_found"),
    ("PROFILE_REPOSTS_EMPTY", "empty"),
    ("SOMETHING_ELSE", "error"),
])
def test_error_items(code, status):
    result = apify.parse_items([{"url": "x", "error": "msg", "errorCode": code}], limit=30)
    assert result.status == status and result.posts == []


def test_parse_items_ok_dedup_and_limit():
    items = [MAXIMEDUPRE_VIDEO, MAXIMEDUPRE_VIDEO, MAXIMEDUPRE_PHOTO, CLOCKWORKS_VIDEO]
    result = apify.parse_items(items, limit=2)
    assert result.status == "ok"
    assert [p.id for p in result.posts] == ["7400000000000000001", "7400000000000000002"]


def test_no_items_is_empty():
    assert apify.parse_items([], limit=30).status == "empty"


def test_input_per_actor():
    assert apify.actor_input("maximedupre~tiktok-reposts", "anya", 30) == {"profiles": ["anya"], "maxItemsPerProfile": 30}
    cw = apify.actor_input("clockworks~tiktok-scraper", "anya", 30)
    assert cw["profiles"] == ["anya"] and cw["profileScrapeSections"] == ["reposts"] and cw["resultsPerPage"] == 30


class FakeResponse(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


def fake_api(statuses, items, seen=None):
    """Apify понарошку: запуск, опрос статуса (по списку), датасет."""
    left = list(statuses)
    seen = seen if seen is not None else []

    def opener(req, timeout):
        seen.append(req)
        path = req.full_url.split("?")[0]
        if path.endswith("/items"):
            body = items
        elif path.endswith("/abort"):
            body = {"data": {}}
        else:
            body = {"data": {"id": "run1", "defaultDatasetId": "ds1", "status": left.pop(0) if len(left) > 1 else left[0]}}
        return FakeResponse(json.dumps(body).encode())

    return opener


def test_fetch_starts_run_polls_and_reads_dataset():
    seen = []
    result = apify.fetch_reposts("anya", 12, token="tok", opener=fake_api(["READY", "RUNNING", "SUCCEEDED"], [MAXIMEDUPRE_VIDEO], seen))
    assert result.status == "ok" and len(result.posts) == 1
    start = seen[0]
    assert start.full_url.startswith("https://api.apify.com/v2/actors/maximedupre~tiktok-reposts/runs?")
    assert "maxTotalChargeUsd=" in start.full_url
    assert json.loads(start.data) == {"profiles": ["anya"], "maxItemsPerProfile": 12}
    assert "/datasets/ds1/items" in seen[-1].full_url
    assert all(r.get_header("Authorization") == "Bearer tok" and "tok" not in r.full_url.split("?")[-1] for r in seen)


def test_timed_out_run_keeps_what_was_collected():
    # За собранные до тайм-аута репосты уже заплачено: терять их нельзя.
    result = apify.fetch_reposts("anya", 12, token="tok", opener=fake_api(["TIMED-OUT"], [MAXIMEDUPRE_VIDEO]))
    assert result.status == "ok" and len(result.posts) == 1


@pytest.mark.parametrize("status,error", [("TIMED-OUT", "apify_timeout"), ("FAILED", "apify_run_failed")])
def test_failed_run_without_items_is_error(status, error):
    result = apify.fetch_reposts("anya", 12, token="tok", opener=fake_api([status], []))
    assert (result.status, result.error) == ("error", error)


def test_stuck_run_is_aborted(monkeypatch):
    monkeypatch.setattr(apify, "WAIT_S", 0)
    seen = []
    result = apify.fetch_reposts("anya", 12, token="tok", opener=fake_api(["RUNNING"], [MAXIMEDUPRE_VIDEO], seen))
    assert any(r.full_url.endswith("/actor-runs/run1/abort") for r in seen)
    assert result.status == "ok"


@pytest.mark.parametrize("code,body,error", [
    (401, {}, "apify_token"),
    (403, {}, "apify_token"),
    (402, {}, "apify_no_credit"),
    (403, {"error": {"type": "platform-feature-disabled", "message": "Monthly usage hard limit exceeded"}}, "apify_no_credit"),
    (500, {}, "apify_http_500"),
])
def test_fetch_http_errors(code, body, error):
    def opener(req, timeout):
        raise urllib.error.HTTPError(req.full_url, code, "x", {}, io.BytesIO(json.dumps(body).encode()))

    result = apify.fetch_reposts("anya", 12, token="tok", opener=opener)
    assert (result.status, result.error) == ("error", error)


def test_reposts_count_is_capped_to_save_credit(monkeypatch):
    monkeypatch.delenv("APIFY_REPOSTS_COUNT", raising=False)
    assert apify.repost_count(100) == 30
    assert apify.repost_count(5) == 5
    monkeypatch.setenv("APIFY_REPOSTS_COUNT", "20")
    assert apify.repost_count(30) == 20
    monkeypatch.setenv("APIFY_REPOSTS_COUNT", "много")
    assert apify.repost_count(100) == 30


def test_token_from_env_file(tmp_path, monkeypatch):
    monkeypatch.delenv("APIFY_TOKEN", raising=False)
    env = tmp_path / ".env"
    env.write_text('REPOSTLESS_URL=https://x\nAPIFY_TOKEN="apify_api_123"\n')
    assert apify.load_token(env) == "apify_api_123"
    monkeypatch.setenv("APIFY_TOKEN", "from_env")
    assert apify.load_token(env) == "from_env"
    monkeypatch.delenv("APIFY_TOKEN")
    assert apify.load_token(tmp_path / "missing.env") is None


def test_background_job_returns_result_and_catches_crash(monkeypatch):
    from repost import browser

    monkeypatch.setenv("APIFY_TOKEN", "tok")
    monkeypatch.setattr(apify, "fetch_reposts", lambda nick, count, token, actor: apify.ApifyResult("ok", [apify.to_post(MAXIMEDUPRE_VIDEO)]))
    assert browser._start_apify("anya", 30)().status == "ok"

    def boom(*a, **k):
        raise RuntimeError("сеть")

    monkeypatch.setattr(apify, "fetch_reposts", boom)
    result = browser._start_apify("anya", 30)()
    assert result.status == "error" and "RuntimeError" in result.error
