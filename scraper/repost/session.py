"""Вход в TikTok в профиле браузера скрапера: без него чужие репосты не видны."""

from __future__ import annotations

import json
import re
from typing import Iterable, Mapping

from .models import Status

# Эти cookies TikTok ставит только после входа в аккаунт.
SESSION_COOKIES = ("sessionid", "sessionid_ss", "sid_tt")


def is_logged_in(cookies: Iterable[Mapping]) -> bool:
    return any(c.get("name") in SESSION_COOKIES and c.get("value") for c in cookies)


def hidden_tab_status(source: str, logged_in: bool) -> Status:
    """Вкладка не показана (или API отдал пустоту): почему.

    Гостю TikTok web чужие репосты не показывает совсем, даже открытые, — тут нужен вход.
    Лайки гость видит, если владелец их открыл, так что их отсутствие — приватность.
    """
    if source == "reposts" and not logged_in:
        return "login"
    return "private"


_SAME_SITE = {"no_restriction": "None", "none": "None", "lax": "Lax", "strict": "Strict"}


def _tiktok(domain: str) -> bool:
    host = domain.lstrip(".").lower()
    return host == "tiktok.com" or host.endswith(".tiktok.com")


def _from_json(raw: list) -> list[dict]:
    """Экспорт расширения Cookie-Editor (и похожих): список объектов с domain/name/value."""
    out = []
    for c in raw:
        if not isinstance(c, dict) or not c.get("name") or not _tiktok(str(c.get("domain") or "")):
            continue
        expires = c.get("expirationDate", c.get("expires"))
        out.append({
            "name": str(c["name"]),
            "value": str(c.get("value") or ""),
            "domain": str(c["domain"]),
            "path": str(c.get("path") or "/"),
            "secure": bool(c.get("secure")),
            "httpOnly": bool(c.get("httpOnly")),
            "expires": int(expires) if expires and not c.get("session") and float(expires) > 0 else -1,
            "sameSite": _SAME_SITE.get(str(c.get("sameSite") or "").lower(), "Lax"),
        })
    return out


def _from_netscape(text: str) -> list[dict]:
    """cookies.txt: domain, flag, path, secure, expires, name, value через табуляцию."""
    out = []
    for line in text.splitlines():
        http_only = line.startswith("#HttpOnly_")
        if http_only:
            line = line[len("#HttpOnly_"):]
        elif not line.strip() or line.startswith("#"):
            continue
        parts = line.split("\t")
        if len(parts) != 7:
            continue
        domain, _flag, path, secure, expires, name, value = parts
        if not _tiktok(domain):
            continue
        out.append({
            "name": name,
            "value": value,
            "domain": domain,
            "path": path or "/",
            "secure": secure.upper() == "TRUE",
            "httpOnly": http_only,
            "expires": int(expires) if expires.isdigit() and int(expires) > 0 else -1,
            "sameSite": "Lax",
        })
    return out


_HEADER_PAIR = re.compile(r"^[A-Za-z0-9_\-.]+=")


def _from_header(text: str) -> list[dict]:
    """Header String (`a=1; b=2`): так Cookie-Editor отдаёт cookies текущей вкладки, без доменов."""
    line = text.strip()
    if "\n" in line or "\t" in line:
        return []
    pairs = [p.strip() for p in line.split(";") if p.strip()]
    if not pairs or not all(_HEADER_PAIR.match(p) for p in pairs):
        return []
    out = []
    for pair in pairs:
        name, value = pair.split("=", 1)
        out.append({
            "name": name, "value": value, "domain": ".tiktok.com", "path": "/",
            "secure": True, "httpOnly": False, "expires": -1, "sameSite": "Lax",
        })
    return out


def _domains(raw: list) -> str:
    found = sorted({str(c.get("domain") or "?").lstrip(".") for c in raw if isinstance(c, dict)})
    return ", ".join(found[:5]) or "нет"


def parse_cookie_file(text: str) -> list[dict]:
    """Cookies TikTok из файла экспорта в формате Playwright.

    Понимает JSON Cookie-Editor, cookies.txt и Header String. В ошибке — только формат
    и домены: значения cookies — это вход в аккаунт, их не печатаем.
    """
    try:
        raw = json.loads(text)
    except json.JSONDecodeError:
        cookies = _from_netscape(text) or _from_header(text)
        if not cookies:
            raise ValueError(
                f"не похоже ни на JSON, ни на cookies.txt, ни на Header String ({len(text)} символов)"
            ) from None
        return cookies
    if isinstance(raw, dict):
        raw = raw.get("cookies") or []
    if not isinstance(raw, list):
        raise ValueError(f"JSON, но не список cookies (а {type(raw).__name__})")
    cookies = _from_json(raw)
    if not cookies:
        raise ValueError(f"в JSON {len(raw)} cookies, но не tiktok.com; домены: {_domains(raw)}")
    return cookies
