"""Разбор того, что отдаёт tiktok.com: страница профиля и ответы /api/repost/item_list."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from typing import Any, Literal

from .models import Post, Stats, UserInfo

ProfileStatus = Literal["public", "private", "not_found", "unknown"]

_REHYDRATION = re.compile(
    r'<script[^>]*id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>(.*?)</script>',
    re.DOTALL,
)

_STAT_KEYS = {
    "likes": "diggCount",
    "comments": "commentCount",
    "saves": "collectCount",
    "shares": "shareCount",
}


@dataclass
class ProfileInfo:
    status: ProfileStatus
    user: UserInfo | None
    sec_uid: str | None
    status_code: int | None


def _int(value: Any) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return 0


def _first_url(image: Any) -> str:
    urls = ((image or {}).get("imageURL") or {}).get("urlList") or []
    return urls[0] if urls else ""


def _stats(item: dict) -> Stats:
    primary = item.get("stats") or {}
    fallback = item.get("statsV2") or {}
    values = {}
    for name, key in _STAT_KEYS.items():
        raw = primary.get(key)
        values[name] = _int(raw if raw is not None else fallback.get(key))
    return Stats(**values)


def _post(item: dict) -> Post | None:
    post_id = str(item.get("id") or "")
    if not post_id:
        return None
    author = item.get("author") or {}
    music = item.get("music") or {}
    images = (item.get("imagePost") or {}).get("images") or []
    if images:
        image_urls = [u for u in (_first_url(i) for i in images) if u]
        cover = _first_url((item.get("imagePost") or {}).get("cover")) or (image_urls[0] if image_urls else "")
        post_type = "photo"
    else:
        image_urls = []
        cover = (item.get("video") or {}).get("cover") or ""
        post_type = "video"
    return Post(
        id=post_id,
        type=post_type,
        author_unique_id=author.get("uniqueId") or "",
        author_nickname=author.get("nickname") or "",
        author_avatar=author.get("avatarThumb") or "",
        desc=item.get("desc") or "",
        music_title=music.get("title") or "",
        cover=cover,
        create_time=_int(item.get("createTime")),
        stats=_stats(item),
        image_urls=image_urls,
        music_url=music.get("playUrl") or "",
    )


def parse_item_list(payload: dict) -> tuple[list[Post], bool]:
    """Посты одной страницы ответа и признак, что есть ещё."""
    posts = [p for p in (_post(i) for i in payload.get("itemList") or []) if p]
    return posts, bool(payload.get("hasMore"))


def merge_posts(existing: list[Post], new: list[Post], limit: int) -> list[Post]:
    """Склеить страницы: без дублей по id, в порядке первого появления, не больше limit."""
    seen = {p.id for p in existing}
    merged = list(existing)
    for post in new:
        if post.id not in seen:
            seen.add(post.id)
            merged.append(post)
    return merged[:limit]


def classify_profile_html(html: str) -> ProfileInfo:
    """Открыт ли профиль, по данным, которые TikTok встраивает в HTML страницы."""
    unknown = ProfileInfo("unknown", None, None, None)
    match = _REHYDRATION.search(html)
    if not match:
        return unknown
    try:
        data = json.loads(match.group(1))
    except json.JSONDecodeError:
        return unknown
    detail = (data.get("__DEFAULT_SCOPE__") or {}).get("webapp.user-detail")
    if not isinstance(detail, dict):
        return unknown
    status_code = detail.get("statusCode")
    user = (detail.get("userInfo") or {}).get("user")
    if status_code not in (0, None) or not user:
        return ProfileInfo("not_found", None, None, status_code)
    info = UserInfo(
        unique_id=user.get("uniqueId") or "",
        nickname=user.get("nickname") or "",
        avatar=user.get("avatarThumb") or "",
    )
    status: ProfileStatus = "private" if user.get("privateAccount") else "public"
    return ProfileInfo(status, info, user.get("secUid"), status_code)
