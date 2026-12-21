import pytest

from repost.session import parse_cookie_file

COOKIE_EDITOR_JSON = """[
  {"domain": ".tiktok.com", "name": "sessionid", "value": "abc", "path": "/", "secure": true,
   "httpOnly": true, "expirationDate": 1830000000.5, "sameSite": "no_restriction", "hostOnly": false},
  {"domain": ".tiktok.com", "name": "ttwid", "value": "t", "path": "/", "secure": true, "session": true, "sameSite": "unspecified"},
  {"domain": ".google.com", "name": "SID", "value": "nope", "path": "/"}
]"""

NETSCAPE = """# Netscape HTTP Cookie File
.tiktok.com\tTRUE\t/\tTRUE\t1830000000\tsessionid\tabc
#HttpOnly_.tiktok.com\tTRUE\t/\tTRUE\t0\tsid_tt\txyz
.youtube.com\tTRUE\t/\tFALSE\t1830000000\tVISITOR\tno
"""


def test_cookie_editor_json_keeps_only_tiktok():
    cookies = parse_cookie_file(COOKIE_EDITOR_JSON)
    assert [c["name"] for c in cookies] == ["sessionid", "ttwid"]
    s = cookies[0]
    assert s == {
        "name": "sessionid", "value": "abc", "domain": ".tiktok.com", "path": "/",
        "secure": True, "httpOnly": True, "expires": 1830000000, "sameSite": "None",
    }
    # Сессионная cookie без срока: Playwright ждёт -1.
    assert cookies[1]["expires"] == -1
    assert cookies[1]["sameSite"] == "Lax"


def test_netscape_cookies_txt():
    cookies = parse_cookie_file(NETSCAPE)
    assert [(c["name"], c["value"]) for c in cookies] == [("sessionid", "abc"), ("sid_tt", "xyz")]
    assert cookies[1]["httpOnly"] is True
    assert cookies[1]["expires"] == -1
    assert cookies[0]["secure"] is True


def test_garbage_is_rejected():
    with pytest.raises(ValueError):
        parse_cookie_file("это не cookies\nвторая строка")


def test_file_without_tiktok_is_rejected():
    with pytest.raises(ValueError):
        parse_cookie_file('[{"domain": ".google.com", "name": "SID", "value": "x"}]')


def test_header_string_is_tiktok_cookies():
    # Cookie-Editor → Export → Header String, снятый на вкладке tiktok.com: доменов в нём нет.
    cookies = parse_cookie_file("sessionid=abc; ttwid=1%7Cx; msToken=m=q\n")
    assert [(c["name"], c["value"]) for c in cookies] == [("sessionid", "abc"), ("ttwid", "1%7Cx"), ("msToken", "m=q")]
    assert all(c["domain"] == ".tiktok.com" and c["path"] == "/" for c in cookies)


def test_error_names_foreign_domains_but_not_values():
    with pytest.raises(ValueError) as err:
        parse_cookie_file('[{"domain": ".google.com", "name": "SID", "value": "secret123"}]')
    assert "google.com" in str(err.value)
    assert "secret123" not in str(err.value)
