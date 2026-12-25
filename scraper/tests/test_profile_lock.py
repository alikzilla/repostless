"""Профиль браузера один на всех: одновременные поиски ждут очереди, а не падают."""

import threading
import time

import pytest

from repost import browser


@pytest.fixture(autouse=True)
def profile_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(browser, "BROWSER_PROFILE_DIR", tmp_path / "browser-profile")


def test_second_search_waits_for_the_first():
    order = []
    taken = threading.Event()

    def first():
        with browser._profile_lock():
            order.append("first in")
            taken.set()
            time.sleep(0.5)
            order.append("first out")

    thread = threading.Thread(target=first)
    thread.start()
    taken.wait(5)
    with browser._profile_lock():
        order.append("second in")
    thread.join()
    assert order == ["first in", "first out", "second in"]


def test_gives_up_when_browser_stays_busy():
    with browser._profile_lock():
        with pytest.raises(TimeoutError, match="browser_busy"):
            with browser._profile_lock(wait_s=0.3):
                pass


def test_lock_is_released_after_error():
    with pytest.raises(RuntimeError):
        with browser._profile_lock():
            raise RuntimeError
    with browser._profile_lock(wait_s=0):
        pass
