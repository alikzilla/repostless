import json

from repost.browser import profile_line
from repost.models import UserInfo


def test_profile_line_is_prefixed_json():
    line = profile_line(UserInfo("anya", "Аня", "https://x/a.jpg"))
    assert line.startswith("PROFILE ")
    assert json.loads(line[len("PROFILE "):]) == {"uniqueId": "anya", "nickname": "Аня", "avatar": "https://x/a.jpg"}
