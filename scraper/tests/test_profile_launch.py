import pytest

from repost import browser


class FakeChromium:
    def __init__(self):
        self.calls = []

    def launch_persistent_context(self, user_data_dir, **kwargs):
        self.calls.append(kwargs)
        return object()


class FakePlaywright:
    def __init__(self):
        self.chromium = FakeChromium()


@pytest.mark.parametrize("headful", [False, True])
def test_both_modes_use_full_chromium(headful, tmp_path, monkeypatch):
    # headless shell и полный Chromium шифруют cookies по-разному: вход, сохранённый
    # одним, другой стирает. Поэтому оба режима — одна и та же программа.
    monkeypatch.setattr(browser, "BROWSER_PROFILE_DIR", tmp_path / "profile")
    pw = FakePlaywright()
    browser._open_profile(pw, headful)
    assert pw.chromium.calls[0]["channel"] == "chromium"
    assert pw.chromium.calls[0]["headless"] is (not headful)
