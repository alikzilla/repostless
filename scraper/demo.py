"""Демо-набор настоящих публичных TikTok-видео для игры без логина: `npm run demo:data`.

Берёт свежие видео известных публичных авторов со страницы creator embed
(`tiktok.com/embed/@ник`, её TikTok отдаёт без капчи и без входа), скачивает
обложки на диск и пишет `data/cache/demo.json`. Демо-агент (`npm run agent:demo`)
раздаёт эти посты игрокам вместо их настоящих репостов.

Фото-посты в демо собираются из обложек других видео: так карусель видна
с настоящими картинками.
"""

from __future__ import annotations

import json
import random
import re
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / "data" / "cache"
MEDIA = CACHE / "media" / "demo"
OUT = CACHE / "demo.json"

CREATORS = [
    "zachking", "khaby.lame", "scout2015", "mrbeast", "gordonramsayofficial", "nasa",
    "bayashi.tiktok", "willsmith", "jasonderulo", "dobretwins", "charlidamelio", "tiktok",
]
UA = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36"
)
STATE = re.compile(r'<script id="__FRONTITY_CONNECT_STATE__"[^>]*>(.*?)</script>', re.S)
SONGS = ["оригинальный звук", "Lo-fi chill — beats", "Ninety One — Mooz", "phonk drift", "Скриптонит — Вечеринка"]


def get(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Referer": "https://www.tiktok.com/"})
    with urllib.request.urlopen(req, timeout=20) as resp:
        return resp.read()


def creator_videos(nick: str) -> tuple[dict, list[dict]]:
    html = get(f"https://www.tiktok.com/embed/@{nick}").decode("utf-8", "replace")
    m = STATE.search(html)
    if not m:
        return {}, []
    data = json.loads(m.group(1))["source"]["data"]
    entry = next((v for k, v in data.items() if k.startswith("/embed/@")), {})
    return entry.get("userInfo") or {}, entry.get("videoList") or []


def save_cover(video_id: str, url: str) -> str | None:
    target = MEDIA / f"{video_id}.jpg"
    if not target.exists():
        try:
            body = get(url)
        except Exception:  # noqa: BLE001
            return None
        if not body or body[:1] == b"<":
            return None
        target.write_bytes(body)
    return f"media/demo/{video_id}.jpg"


def main() -> None:
    MEDIA.mkdir(parents=True, exist_ok=True)
    rng = random.Random(42)
    videos: list[dict] = []
    for nick in CREATORS:
        try:
            user, items = creator_videos(nick)
        except Exception as exc:  # noqa: BLE001
            print(f"  @{nick}: {exc}", file=sys.stderr)
            continue
        kept = 0
        for it in items:
            if it.get("privateItem") or not it.get("id"):
                continue
            cover = save_cover(it["id"], it.get("originCoverUrl") or it.get("coverUrl") or "")
            if not cover:
                continue
            plays = int(it.get("playCount") or 0) or rng.randint(50_000, 5_000_000)
            likes = int(plays * rng.uniform(0.04, 0.14))
            videos.append({
                "id": it["id"],
                "type": "video",
                "images": [],
                "audio": None,
                "authorUniqueId": it.get("authorUniqueId") or nick,
                "authorNickname": user.get("nickname") or nick,
                "authorAvatar": "",
                "desc": (it.get("desc") or "").strip(),
                "musicTitle": rng.choice(SONGS),
                "cover": f"/cache/{cover}",
                "createTime": 0,
                "stats": {
                    "likes": likes,
                    "comments": int(likes * rng.uniform(0.005, 0.03)),
                    "saves": int(likes * rng.uniform(0.03, 0.12)),
                    "shares": int(likes * rng.uniform(0.01, 0.06)),
                },
            })
            kept += 1
        print(f"  @{nick}: {kept} видео", file=sys.stderr)

    # Фото-посты из обложек: по 3–5 картинок, у каждой карусели свой «автор».
    photos: list[dict] = []
    pool = [v for v in videos]
    rng.shuffle(pool)
    captions = ["мемы на вечер", "лучшие кадры недели", "это мы на выходных", "сохраняй, пригодится", "угадай фильм по кадру"]
    for i in range(0, min(len(pool), 40), 4):
        group = pool[i:i + rng.randint(3, 5)]
        if len(group) < 3:
            break
        base = group[0]
        photos.append({
            **base,
            "id": f"demo-photo-{i}",
            "type": "photo",
            "images": [v["cover"].removeprefix("/cache/") for v in group],
            "cover": "",
            "desc": rng.choice(captions),
        })

    posts = videos + photos
    rng.shuffle(posts)
    OUT.write_text(json.dumps(posts, ensure_ascii=False))
    print(f"готово: {len(videos)} видео и {len(photos)} фото-постов → {OUT.relative_to(ROOT)}", file=sys.stderr)


if __name__ == "__main__":
    main()
