import pytest

from repost.models import Post, ScrapeResult, Stats, UserInfo, combine_sources, normalize_username


@pytest.mark.parametrize(
    "raw",
    [
        "nick",
        "@nick",
        " @Nick ",
        "NICK",
        "https://www.tiktok.com/@nick",
        "https://www.tiktok.com/@Nick?lang=ru",
        "tiktok.com/@nick/",
    ],
)
def test_normalize_username(raw):
    assert normalize_username(raw) == "nick"


def test_normalize_username_rejects_empty():
    with pytest.raises(ValueError):
        normalize_username(" @ ")


def test_photo_post_to_dict_hides_source_urls():
    p = Post(
        id="1",
        type="photo",
        author_unique_id="a",
        author_nickname="A",
        author_avatar="av",
        desc="d",
        music_title="m",
        cover="c",
        create_time=10,
        stats=Stats(1, 2, 3, 4),
        image_urls=["http://x/1"],
        music_url="http://x/m",
        images=["media/1/1.jpg"],
        audio="media/1/audio.mp3",
    )
    assert p.to_dict() == {
        "id": "1",
        "type": "photo",
        "kind": "repost",
        "images": ["media/1/1.jpg"],
        "audio": "media/1/audio.mp3",
        "authorUniqueId": "a",
        "authorNickname": "A",
        "authorAvatar": "av",
        "desc": "d",
        "musicTitle": "m",
        "cover": "c",
        "createTime": 10,
        "stats": {"likes": 1, "comments": 2, "saves": 3, "shares": 4},
    }


def test_video_post_defaults():
    p = Post(
        id="v",
        type="video",
        author_unique_id="a",
        author_nickname="A",
        author_avatar="av",
        desc="",
        music_title="",
        cover="c",
        create_time=1,
        stats=Stats(0, 0, 0, 0),
    )
    d = p.to_dict()
    assert d["images"] == [] and d["audio"] is None
    assert d["kind"] == "repost"


def test_result_to_dict():
    r = ScrapeResult(
        status="private",
        user=UserInfo("n", "N", "av"),
        posts=[],
        took_ms=5,
        error="account_private",
        dropped=2,
    )
    assert r.to_dict() == {
        "status": "private",
        "sources": {},
        "user": {"uniqueId": "n", "nickname": "N", "avatar": "av"},
        "videos": [],
        "tookMs": 5,
        "error": "account_private",
    }


@pytest.mark.parametrize(
    "sources,expected",
    [
        ({"reposts": "ok", "likes": "private"}, "ok"),
        ({"reposts": "private", "likes": "ok"}, "ok"),
        ({"reposts": "private", "likes": "private"}, "private"),
        ({"reposts": "empty", "likes": "private"}, "empty"),
        ({"reposts": "captcha", "likes": "private"}, "captcha"),
        ({"reposts": "error", "likes": "private"}, "error"),
        ({"reposts": "login", "likes": "ok"}, "ok"),
        ({"reposts": "login", "likes": "private"}, "login"),
        ({"reposts": "login", "likes": "empty"}, "login"),
        ({"reposts": "login", "likes": "error"}, "login"),
        ({"reposts": "login", "likes": "captcha"}, "captcha"),
        ({}, "error"),
    ],
)
def test_combine_sources(sources, expected):
    assert combine_sources(sources) == expected
