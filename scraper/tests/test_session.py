import pytest

from repost.session import is_logged_in, hidden_tab_status


def test_guest_cookies_are_not_a_login():
    guest = [{"name": n, "value": "x"} for n in ("ttwid", "msToken", "tt_chain_token", "_waftokenid")]
    assert not is_logged_in(guest)


@pytest.mark.parametrize("name", ["sessionid", "sessionid_ss", "sid_tt"])
def test_session_cookie_means_logged_in(name):
    assert is_logged_in([{"name": "ttwid", "value": "x"}, {"name": name, "value": "abc"}])


def test_empty_session_cookie_is_not_a_login():
    # После выхода TikTok оставляет cookie с пустым значением.
    assert not is_logged_in([{"name": "sessionid", "value": ""}])


def test_hidden_reposts_for_guest_need_login():
    # Гостю TikTok не показывает чужие репосты вовсе: «скрыты» — неправда, нужен вход.
    assert hidden_tab_status("reposts", logged_in=False) == "login"


def test_hidden_reposts_for_logged_in_are_private():
    assert hidden_tab_status("reposts", logged_in=True) == "private"


@pytest.mark.parametrize("logged_in", [False, True])
def test_hidden_likes_are_private(logged_in):
    # Лайки гостю видны, если владелец их открыл: скрыты — значит закрыты.
    assert hidden_tab_status("likes", logged_in=logged_in) == "private"
