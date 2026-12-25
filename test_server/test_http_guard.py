import json

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from test_server.main import app

client = TestClient(app)


@pytest.fixture(autouse=True)
def reset_before_each():
    client.post("/api/test/reset-uploads")
    client.get("/api/settings/reset")
    yield


def test_save_wrong_content_type_is_415_and_changes_nothing():
    before = client.get("/api/settings").json()["wifi"]["ssid"][2]["value"]
    body = json.dumps({"wifi": {"ssid": ["text", "SSID", {"value": "WrongType"}]}}).encode()
    for headers in (
        {"Content-Type": "text/plain"},
        {"Content-Type": "application/jsonp"},
        {"Content-Type": "text/json"},
        {"Content-Type": "application/json, text/plain"},
    ):
        r = client.post("/api/settings/save", content=body, headers=headers)
        assert r.status_code == 415, headers
        assert r.text == "Expected application/json"
    r = client.post("/api/settings/save", content=body)
    assert r.status_code == 415
    assert r.text == "Expected application/json"
    assert client.get("/api/settings").json()["wifi"]["ssid"][2]["value"] == before


@pytest.mark.parametrize("path, body", [
    ("/api/settings/save", {}),
    ("/api/settings/reset", {}),
    ("/api/system/reboot", {}),
    ("/api/button", {"group": "wifi", "key": "join"}),
    ("/api/upload/audio/clip", {"name": "beep.mp3", "size": 10, "type": "audio/mpeg"}),
])
def test_mutating_posts_require_json_content_type(path, body):
    r = client.post(
        path,
        content=json.dumps(body).encode(),
        headers={"Content-Type": "text/plain"},
    )
    assert r.status_code == 415
    assert r.text == "Expected application/json"


def test_json_content_type_case_and_parameters_accepted():
    r = client.post("/api/settings/save", content=b"{}",
                    headers={"Content-Type": "Application/JSON; charset=utf-8"})
    assert r.status_code == 200
    meta = json.dumps({"name": "beep.mp3", "size": 10, "type": "audio/mpeg"}).encode()
    r = client.post("/api/upload/audio/clip", content=meta,
                    headers={"Content-Type": "application/json ; charset=utf-8"})
    assert r.status_code == 200


def test_get_reset_is_unchanged_but_post_reset_requires_json():
    assert client.get("/api/settings/reset").status_code == 200
    r = client.post("/api/settings/reset", content=b"{}",
                    headers={"Content-Type": "text/plain"})
    assert r.status_code == 415


def _denied_upgrade(origin):
    with pytest.raises(WebSocketDisconnect) as exc:
        with client.websocket_connect("/api/events", headers={"origin": origin}):
            pass
    return exc.value


def test_ws_rejects_foreign_and_null_origins():
    for origin in ("http://evil.example", "null"):
        err = _denied_upgrade(origin)
        assert getattr(err, "status_code", None) == 403, origin


def test_ws_allows_missing_and_same_origin():
    with client.websocket_connect("/api/events") as ws:
        assert ws.receive_json()["type"] == "status"
    with client.websocket_connect(
        "/api/events", headers={"origin": "HTTP://TESTSERVER"}
    ) as ws:
        assert ws.receive_json()["type"] == "status"
