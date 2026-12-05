from repost.media import attach_photo_media
from repost.models import Post, Stats


def make_post(post_id: str, post_type: str, image_urls=(), music_url: str = "") -> Post:
    return Post(
        id=post_id,
        type=post_type,
        author_unique_id="a",
        author_nickname="A",
        author_avatar="",
        desc="",
        music_title="",
        cover="",
        create_time=1,
        stats=Stats(0, 0, 0, 0),
        image_urls=list(image_urls),
        music_url=music_url,
    )


def make_photo(post_id, image_urls, music_url):
    return make_post(post_id, "photo", image_urls, music_url)


def test_photo_media_written(tmp_path):
    files = {"https://i/1": b"A", "https://i/2": b"B", "https://m/1": b"M"}
    out = attach_photo_media(make_photo("p1", ["https://i/1", "https://i/2"], "https://m/1"), files.get, tmp_path)
    assert out.images == ["media/p1/1.jpg", "media/p1/2.jpg"]
    assert out.audio == "media/p1/audio.mp3"
    assert (tmp_path / "media/p1/2.jpg").read_bytes() == b"B"
    assert (tmp_path / "media/p1/audio.mp3").read_bytes() == b"M"


def test_missing_audio_keeps_post(tmp_path):
    out = attach_photo_media(make_photo("p1", ["https://i/1"], "https://m/x"), {"https://i/1": b"A"}.get, tmp_path)
    assert out.audio is None and out.images == ["media/p1/1.jpg"]


def test_no_music_url_keeps_post(tmp_path):
    out = attach_photo_media(make_photo("p1", ["https://i/1"], ""), {"https://i/1": b"A"}.get, tmp_path)
    assert out.audio is None


def test_failed_image_drops_post_and_cleans_up(tmp_path):
    out = attach_photo_media(make_photo("p1", ["https://i/1", "https://i/2"], ""), {"https://i/1": b"A"}.get, tmp_path)
    assert out is None
    assert not (tmp_path / "media/p1").exists()


def test_fetch_exception_counts_as_failure(tmp_path):
    def boom(url):
        raise TimeoutError

    assert attach_photo_media(make_photo("p1", ["https://i/1"], ""), boom, tmp_path) is None
    assert not (tmp_path / "media/p1").exists()


def test_photo_without_images_is_dropped(tmp_path):
    assert attach_photo_media(make_photo("p1", [], ""), lambda u: b"x", tmp_path) is None


def test_video_untouched(tmp_path):
    v = make_post("v1", "video")
    assert attach_photo_media(v, lambda u: None, tmp_path) is v
