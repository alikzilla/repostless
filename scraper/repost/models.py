"""Формат данных скрапера — тот же, что потом читает Node-сервер игры."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Literal

PostType = Literal["video", "photo"]
PostKind = Literal["repost", "like"]
# login — вкладку не видно, потому что в браузере скрапера нет входа в TikTok.
Status = Literal["ok", "private", "not_found", "empty", "captcha", "login", "error"]

_PROFILE_URL = re.compile(r"tiktok\.com/@([^/?#\s]+)", re.IGNORECASE)


def normalize_username(raw: str) -> str:
    """Ник в любом виде (`@Nick`, ссылка на профиль) → `nick`."""
    text = raw.strip()
    match = _PROFILE_URL.search(text)
    if match:
        text = match.group(1)
    text = text.lstrip("@").strip().lower()
    if not text:
        raise ValueError("пустой ник")
    return text


@dataclass
class Stats:
    likes: int
    comments: int
    saves: int
    shares: int

    def to_dict(self) -> dict:
        return {
            "likes": self.likes,
            "comments": self.comments,
            "saves": self.saves,
            "shares": self.shares,
        }


@dataclass
class UserInfo:
    unique_id: str
    nickname: str
    avatar: str

    def to_dict(self) -> dict:
        return {"uniqueId": self.unique_id, "nickname": self.nickname, "avatar": self.avatar}


@dataclass
class Post:
    id: str
    type: PostType
    author_unique_id: str
    author_nickname: str
    author_avatar: str
    desc: str
    music_title: str
    cover: str
    create_time: int
    stats: Stats
    # Исходные ссылки TikTok: протухают, наружу не отдаются.
    image_urls: list[str] = field(default_factory=list)
    music_url: str = ""
    # Скачанное медиа фото-поста, пути относительно media root.
    images: list[str] = field(default_factory=list)
    audio: str | None = None
    # Откуда пост у пользователя: репостнул или лайкнул.
    kind: PostKind = "repost"

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "type": self.type,
            "kind": self.kind,
            "images": list(self.images),
            "audio": self.audio,
            "authorUniqueId": self.author_unique_id,
            "authorNickname": self.author_nickname,
            "authorAvatar": self.author_avatar,
            "desc": self.desc,
            "musicTitle": self.music_title,
            "cover": self.cover,
            "createTime": self.create_time,
            "stats": self.stats.to_dict(),
        }


@dataclass
class ScrapeResult:
    status: Status
    user: UserInfo | None
    posts: list[Post]
    took_ms: int
    error: str | None = None
    # Сколько фото-постов выкинуто из-за нескачанных картинок (для отчёта, не для игры).
    dropped: int = 0
    # Итог по каждой вкладке: {"reposts": "ok", "likes": "private"}.
    sources: dict[str, Status] = field(default_factory=dict)

    def to_dict(self) -> dict:
        return {
            "status": self.status,
            "sources": dict(self.sources),
            "user": self.user.to_dict() if self.user else None,
            "videos": [p.to_dict() for p in self.posts],
            "tookMs": self.took_ms,
            "error": self.error,
        }


def combine_sources(sources: dict[str, Status]) -> Status:
    """Общий итог по вкладкам: хоть одна дала посты — ok; иначе самое понятное объяснение."""
    values = list(sources.values())
    if not values:
        return "error"
    for status in ("ok", "captcha", "not_found", "login"):
        if status in values:
            return status
    if all(v == "private" for v in values):
        return "private"
    if all(v in ("private", "empty") for v in values):
        return "empty"
    return "error"
