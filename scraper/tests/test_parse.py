import json
from pathlib import Path

from repost.parse import classify_profile_html, merge_posts, parse_item_list

F = Path(__file__).parent / "fixtures"


def load(name: str) -> dict:
    return json.loads((F / name).read_text())


def test_video_item():
    posts, has_more = parse_item_list(load("item_list_page1.json"))
    v = posts[0]
    assert has_more is True
    assert (v.id, v.type, v.cover, v.create_time) == ("v1", "video", "https://c/v1.jpg", 100)
    assert (v.author_unique_id, v.author_nickname, v.author_avatar) == ("auth1", "Автор", "https://a/1.jpg")
    assert (v.desc, v.music_title) == ("видео", "трек")
    assert v.stats.to_dict() == {"likes": 1200, "comments": 30, "saves": 40, "shares": 5}
    assert v.image_urls == []


def test_photo_item_uses_first_url_and_statsv2():
    p = parse_item_list(load("item_list_page1.json"))[0][1]
    assert p.type == "photo"
    assert p.image_urls == ["https://i/1a.jpg", "https://i/2a.jpg"]
    assert p.cover == "https://c/p1.jpg"
    assert p.music_url == "https://m/2.mp3"
    assert p.stats.to_dict() == {"likes": 7, "comments": 1, "saves": 0, "shares": 2}


def test_merge_dedupes_and_limits():
    a, _ = parse_item_list(load("item_list_page1.json"))
    b, more = parse_item_list(load("item_list_page2.json"))
    assert more is False
    assert [p.id for p in merge_posts(a, b, 30)] == ["v1", "p1", "v2"]
    assert [p.id for p in merge_posts(a, b, 2)] == ["v1", "p1"]


def test_item_without_id_is_skipped():
    posts, has_more = parse_item_list({"hasMore": False, "itemList": [{"desc": "x"}]})
    assert posts == [] and has_more is False


def test_missing_item_list_is_empty_page():
    assert parse_item_list({"statusCode": 0}) == ([], False)


def test_profile_public():
    info = classify_profile_html((F / "profile_public.html").read_text())
    assert (info.status, info.sec_uid, info.status_code) == ("public", "SEC", 0)
    assert (info.user.unique_id, info.user.nickname, info.user.avatar) == ("nick", "Ник", "https://a/n.jpg")


def test_profile_private():
    info = classify_profile_html((F / "profile_private.html").read_text())
    assert info.status == "private" and info.user.unique_id == "nick"


def test_profile_missing():
    info = classify_profile_html((F / "profile_missing.html").read_text())
    assert (info.status, info.status_code, info.user) == ("not_found", 10221, None)


def test_profile_without_script_is_unknown():
    assert classify_profile_html("<html></html>").status == "unknown"


def test_profile_with_broken_json_is_unknown():
    html = '<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">{oops</script>'
    assert classify_profile_html(html).status == "unknown"
