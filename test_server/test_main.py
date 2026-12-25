from fastapi.testclient import TestClient
from test_server.main import app
import pytest

client = TestClient(app)


@pytest.fixture(autouse=True)
def reset_before_each():
    client.post("/api/test/reset-uploads")
    client.get("/api/settings/reset")
    yield


def test_get_settings_returns_nested_json():
    response = client.get("/api/settings")
    assert response.status_code == 200
    data = response.json()
    assert "_meta" in data
    assert "wifi" in data
    assert "gpio" in data
    # wifi.ssid should be [type, label, opts]
    ssid = data["wifi"]["ssid"]
    assert isinstance(ssid, list)
    assert len(ssid) == 3
    assert ssid[0] == "text"
    assert "value" in ssid[2]
    # gpio.pin should be [type, label, opts]
    pin = data["gpio"]["pin"]
    assert pin[0] == "number"
    assert "value" in pin[2]


def test_get_settings_returns_current_values():
    # Change a value via POST /api/settings/apply
    client.post("/api/settings/apply", json={"wifi": {"ssid": ["text", "SSID", {"value": "MyNet"}]}})
    response = client.get("/api/settings")
    data = response.json()
    assert data["wifi"]["ssid"][2]["value"] == "MyNet"


def test_settings_save_persists_to_nvs():
    response = client.post("/api/settings/save", json={"wifi": {"ssid": ["text", "SSID", {"value": "SavedNet"}]}})
    assert response.status_code == 200
    # Verify via GET
    data = client.get("/api/settings").json()
    assert data["wifi"]["ssid"][2]["value"] == "SavedNet"


def test_settings_apply_updates_applied_only():
    # Set via save (goes to both nvs and applied)
    client.post("/api/settings/save", json={"gpio": {"pin": ["number", "Pin", {"value": 5}]}})
    # Apply a different value (goes to applied only)
    response = client.post("/api/settings/apply", json={"gpio": {"pin": ["number", "Pin", {"value": 10}]}})
    assert response.status_code == 200
    # GET should return the applied value
    data = client.get("/api/settings").json()
    assert data["gpio"]["pin"][2]["value"] == 10


def test_settings_save_rejects_invalid_json():
    response = client.post("/api/settings/save", content=b"not json", headers={"Content-Type": "application/json"})
    assert response.status_code == 400


def test_settings_apply_rejects_invalid_json():
    response = client.post("/api/settings/apply", content=b"bad", headers={"Content-Type": "application/json"})
    assert response.status_code == 400


def test_old_endpoints_return_404():
    assert client.get("/manifest.json").status_code == 404
    assert client.get("/groups/wifi.json").status_code == 404
    resp = client.post("/api/save", json={})
    assert resp.status_code in (404, 405)
    resp = client.post("/api/apply", json={})
    assert resp.status_code in (404, 405)


def test_dirty_false_initially():
    data = client.get("/api/settings").json()
    assert data["_meta"]["dirty"] is False


def test_dirty_true_after_apply():
    client.post("/api/settings/apply", json={"wifi": {"ssid": ["text", "SSID", {"value": "MyNet"}]}})
    data = client.get("/api/settings").json()
    assert data["_meta"]["dirty"] is True


def test_dirty_false_after_save():
    client.post("/api/settings/apply", json={"wifi": {"ssid": ["text", "SSID", {"value": "MyNet"}]}})
    data = client.get("/api/settings").json()
    assert data["_meta"]["dirty"] is True
    client.post("/api/settings/save", json={"wifi": {"ssid": ["text", "SSID", {"value": "MyNet"}]}})
    data = client.get("/api/settings").json()
    assert data["_meta"]["dirty"] is False


def test_dirty_false_after_reset():
    client.post("/api/settings/apply", json={"wifi": {"ssid": ["text", "SSID", {"value": "MyNet"}]}})
    data = client.get("/api/settings").json()
    assert data["_meta"]["dirty"] is True
    client.get("/api/settings/reset")
    data = client.get("/api/settings").json()
    assert data["_meta"]["dirty"] is False


def test_ws_connect_receives_settings():
    with client.websocket_connect("/api/events") as ws:
        ws.receive_json()  # status push
        data = ws.receive_json()  # settings push
        assert "_meta" in data
        assert "wifi" in data.get("data", {})
        assert "gpio" in data.get("data", {})


def test_ws_apply_updates_applied():
    with client.websocket_connect("/api/events") as ws:
        ws.receive_json()  # status push
        ws.receive_json()  # initial settings
        ws.send_json({"action": "apply", "i": 1, "data": {"wifi": {"ssid": ["text", "SSID", {"value": "WSTest"}]}}})
        ack = ws.receive_json()
        assert ack["type"] == "ack"
        assert ack["i"] == 1
        assert ack["d"]["wifi.ssid"] == "WSTest"
        pushed = ws.receive_json()  # settings broadcast, written after the ack
        assert pushed["data"]["wifi"]["ssid"][2]["value"] == "WSTest"


def test_ws_apply_makes_dirty():
    with client.websocket_connect("/api/events") as ws:
        ws.receive_json()  # status push
        ws.receive_json()  # initial settings
        ws.send_json({"action": "apply", "i": 1, "data": {"wifi": {"ssid": ["text", "SSID", {"value": "DirtyMaker"}]}}})
        ack = ws.receive_json()
        assert ack["type"] == "ack"
        pushed = ws.receive_json()  # settings broadcast, written after the ack
        assert pushed["_meta"]["dirty"] is True


def test_external_change_broadcasts_to_all_clients():
    with client.websocket_connect("/api/events") as ws1, \
         client.websocket_connect("/api/events") as ws2:
        ws1.receive_json()  # status
        ws1.receive_json()  # settings
        ws2.receive_json()  # status
        ws2.receive_json()  # settings
        client.post("/api/settings/external-change", json={"wifi": {"ssid": ["text", "SSID", {"value": "ExtChange"}]}})
        data1 = ws1.receive_json()
        data2 = ws2.receive_json()
        assert data1["data"]["wifi"]["ssid"][2]["value"] == "ExtChange"
        assert data2["data"]["wifi"]["ssid"][2]["value"] == "ExtChange"


def test_set_dirty_endpoint():
    client.post("/api/settings/set-dirty", json={"dirty": True})
    data = client.get("/api/settings").json()
    assert data["_meta"]["dirty"] is True

    client.post("/api/settings/set-dirty", json={"dirty": False})
    data = client.get("/api/settings").json()
    assert data["_meta"]["dirty"] is False


def test_password_wire_is_write_only_with_boolean_set():
    data = client.get("/api/settings").json()
    pw = data["wifi"]["password"][2]
    assert "value" not in pw
    assert pw["set"] is False
    assert pw["attrs"] == {
        "maxlength": 64, "placeholder": "Enter password", "required": True}
    assert pw["help"] == "Wi-Fi password — required, up to 64 characters"

    with client.websocket_connect("/api/events") as ws:
        ws.receive_json()  # status push
        initial = ws.receive_json()
        assert initial["data"]["wifi"]["password"][2] == pw

        ws.send_json({"action": "apply", "i": 1, "data": {
            "wifi": {"password": ["password", "Password", {"value": "secret123"}]}}})
        ack = ws.receive_json()
        assert ack["type"] == "ack" and ack["i"] == 1
        assert ack["d"]["wifi.password"] is True
        assert ack["e"] == {}
        pushed = ws.receive_json()
        pw2 = pushed["data"]["wifi"]["password"][2]
        assert "value" not in pw2 and pw2["set"] is True
        assert "secret123" not in str(ack)
        assert "secret123" not in str(pushed)

        ws.send_json({"action": "sync", "i": 2})
        sync = ws.receive_json()
        assert sync["type"] == "settings" and sync["i"] == 2
        pw3 = sync["data"]["wifi"]["password"][2]
        assert "value" not in pw3 and pw3["set"] is True
        assert "secret123" not in str(sync)

        # Missing value key and empty string both keep the stored secret.
        ws.send_json({"action": "apply", "i": 3, "data": {
            "wifi": {"password": ["password", "Password", {"attrs": {"maxlength": 64}}]}}})
        ack = ws.receive_json()
        assert ack["d"]["wifi.password"] is True
        assert "secret123" not in str(ack)
        ws.send_json({"action": "apply", "i": 4, "data": {
            "wifi": {"password": ["password", "Password", {"value": ""}]}}})
        ack = ws.receive_json()
        assert ack["d"]["wifi.password"] is True
        # No broadcast follows a keep, so the next frame is this sync reply.
        ws.send_json({"action": "sync", "i": 5})
        nxt = ws.receive_json()
        assert nxt["type"] == "settings" and nxt["i"] == 5
        assert nxt["data"]["wifi"]["password"][2]["set"] is True

        # Explicit null clears.
        ws.send_json({"action": "apply", "i": 6, "data": {
            "wifi": {"password": ["password", "Password", {"value": None}]}}})
        ack = ws.receive_json()
        assert ack["d"]["wifi.password"] is False
        pushed = ws.receive_json()
        pw4 = pushed["data"]["wifi"]["password"][2]
        assert "value" not in pw4 and pw4["set"] is False
        assert "secret123" not in str(pushed)

        # Missing value key after clear stays unset.
        ws.send_json({"action": "apply", "i": 7, "data": {
            "wifi": {"password": ["password", "Password", {}]}}})
        ack = ws.receive_json()
        assert ack["d"]["wifi.password"] is False


@pytest.mark.parametrize("bad", [123, True, [1], {"x": 1}])
def test_password_invalid_type_rejects_and_aborts(bad):
    r = client.post("/api/settings/save", json={
        "wifi": {"password": ["password", "Password", {"value": "secret123"}]}})
    assert r.status_code == 200
    with client.websocket_connect("/api/events") as ws:
        ws.receive_json()  # status push
        ws.receive_json()  # settings push
        ws.send_json({"action": "apply", "i": 1, "data": {"wifi": {
            "password": ["password", "Password", {"value": bad}],
            "ssid": ["text", "SSID", {"value": "ShouldNotApply"}],
        }}})
        ack = ws.receive_json()
        assert ack["e"]["wifi.password"] == "rejected"
        assert ack["d"]["wifi.password"] is True
        data = client.get("/api/settings").json()
        assert data["wifi"]["ssid"][2]["value"] == "MyNetwork"
        assert data["wifi"]["password"][2]["set"] is True
        assert "value" not in data["wifi"]["password"][2]


def test_password_save_rules_and_invalid_type_rejects():
    r = client.post("/api/settings/save", json={
        "wifi": {"password": ["password", "Password", {"value": "secret123"}]}})
    assert r.status_code == 200
    data = client.get("/api/settings").json()
    pw = data["wifi"]["password"][2]
    assert pw["set"] is True and "value" not in pw
    assert "secret123" not in str(data)

    # Missing value key and empty string keep; explicit null clears.
    r = client.post("/api/settings/save", json={
        "wifi": {"password": ["password", "Password", {"attrs": {}}]}})
    assert r.status_code == 200
    assert client.get("/api/settings").json()["wifi"]["password"][2]["set"] is True
    r = client.post("/api/settings/save", json={
        "wifi": {"password": ["password", "Password", {"value": ""}]}})
    assert r.status_code == 200
    assert client.get("/api/settings").json()["wifi"]["password"][2]["set"] is True
    r = client.post("/api/settings/save", json={
        "wifi": {"password": ["password", "Password", {"value": None}]}})
    assert r.status_code == 200
    assert client.get("/api/settings").json()["wifi"]["password"][2]["set"] is False

    # Set again, then an invalid type returns 400 and applies no later field.
    r = client.post("/api/settings/save", json={
        "wifi": {"password": ["password", "Password", {"value": "secret123"}]}})
    assert r.status_code == 200
    r = client.post("/api/settings/save", json={"wifi": {
        "password": ["password", "Password", {"value": [1]}],
        "ssid": ["text", "SSID", {"value": "LaterNet"}],
    }})
    assert r.status_code == 400
    data = client.get("/api/settings").json()
    assert data["wifi"]["ssid"][2]["value"] == "MyNetwork"
    assert data["wifi"]["password"][2]["set"] is True


def test_http_apply_password_rules():
    r = client.post("/api/settings/apply", json={
        "wifi": {"password": ["password", "Password", {"value": "secret123"}]}})
    assert r.status_code == 200
    pw = client.get("/api/settings").json()["wifi"]["password"][2]
    assert pw["set"] is True and "value" not in pw

    r = client.post("/api/settings/apply", json={
        "wifi": {"password": ["password", "Password", {"attrs": {}}]}})
    assert r.status_code == 200
    assert client.get("/api/settings").json()["wifi"]["password"][2]["set"] is True

    r = client.post("/api/settings/apply", json={
        "wifi": {"password": ["password", "Password", {"value": None}]}})
    assert r.status_code == 200
    assert client.get("/api/settings").json()["wifi"]["password"][2]["set"] is False

    r = client.post("/api/settings/apply", json={"wifi": {
        "password": ["password", "Password", {"value": 123}],
        "ssid": ["text", "SSID", {"value": "ShouldNotApply"}],
    }})
    assert r.status_code == 400
    data = client.get("/api/settings").json()
    assert data["wifi"]["ssid"][2]["value"] == "MyNetwork"
    assert data["wifi"]["password"][2]["set"] is False



