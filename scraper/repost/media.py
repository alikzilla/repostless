"""Скачивание картинок и музыки фото-постов: ссылки TikTok протухают через несколько часов."""

from __future__ import annotations

import shutil
from dataclasses import replace
from pathlib import Path
from typing import Callable

from .models import Post

Fetch = Callable[[str], "bytes | None"]


def _get(fetch: Fetch, url: str) -> bytes | None:
    try:
        return fetch(url) or None
    except Exception:
        return None


def attach_photo_media(post: Post, fetch: Fetch, media_root: Path) -> Post | None:
    """Скачать медиа фото-поста. None — если не скачалась хоть одна картинка."""
    if post.type != "photo":
        return post
    if not post.image_urls:
        return None

    rel_dir = Path("media") / post.id
    target = media_root / rel_dir
    target.mkdir(parents=True, exist_ok=True)

    images: list[str] = []
    for index, url in enumerate(post.image_urls, start=1):
        data = _get(fetch, url)
        if data is None:
            shutil.rmtree(target, ignore_errors=True)
            return None
        name = f"{index}.jpg"
        (target / name).write_bytes(data)
        images.append((rel_dir / name).as_posix())

    audio: str | None = None
    if post.music_url:
        data = _get(fetch, post.music_url)
        if data is not None:
            (target / "audio.mp3").write_bytes(data)
            audio = (rel_dir / "audio.mp3").as_posix()

    return replace(post, images=images, audio=audio)
