import asyncio
import os
import subprocess
import sys
from pathlib import Path

import pytest

from test_server import demo_profile

SETTINGS = demo_profile.SETTINGS
STATUS = demo_profile.STATUS

TYPES = {"text", "password", "checkbox", "select", "number", "range",
         "color", "radio", "switch", "file", "textarea", "email", "tel", "url"}


def field_keys():
    return [(g, k) for g, fields in SETTINGS.items()
            for k in fields if k != "label" and fields[k][0] != "button"]


def button_keys():
    return [(g, k) for g, fields in SETTINGS.items()
            for k in fields if k != "label" and fields[k][0] == "button"]


def test_groups_and_counts():
    assert set(SETTINGS) == {"wifi", "led", "file", "owner", "advanced", "demo"}
    assert set(STATUS) == {"device"}
    keys = field_keys()
    assert len(keys) == 19
    buttons = button_keys()
    assert buttons == [("wifi", "scan"), ("wifi", "join")]
    assert list(SETTINGS["wifi"]) == [
        "label", "ssid", "scan", "password", "join", "auto_join"]
    assert SETTINGS["wifi"]["ssid"][2]["value"] == ""
    assert SETTINGS["wifi"]["ssid"][2]["options"] == []
    assert SETTINGS["wifi"]["password"][2]["value"] == ""
    assert SETTINGS["wifi"]["scan"][1:] == ["Scan", {
        "enabled": True, "variant": "secondary",
        "help": "Find nearby 2.4 GHz networks"}]
    assert SETTINGS["wifi"]["join"][1:] == ["Join", {
        "enabled": True,
        "help": "Connect using the SSID and password above"}]
    types = [SETTINGS[g][k][0] for g, k in keys]
    assert set(types) == TYPES
    assert types.count("select") == 2
    assert types.count("number") == 2
    assert types.count("radio") == 2
    assert types.count("checkbox") == 2
    assert SETTINGS["demo"]["level"][0] == "radio"
    assert [o[0] for o in SETTINGS["demo"]["level"][2]["options"]] == [
        "none", "info", "warning", "error"]
    assert SETTINGS["demo"]["text"][2]["value"] == "Test message"
    assert SETTINGS["demo"]["text"][2]["help"] == "Shown in the status row"
    assert {k for k in STATUS["device"] if k != "label"} == {
        "chip", "mac", "uptime", "heap", "ap_ip", "home_ip", "wifi", "rssi"}


def test_contract_values():
    assert "required" not in SETTINGS["wifi"]["password"][2].get("attrs", {})
    assert SETTINGS["wifi"]["password"][2]["help"] == \
        "8–63 characters; stored write-only; type to replace"
    notes = SETTINGS["file"]["notes"][2]
    assert ".txt" in notes["accept"]
    assert notes["max_size"] == 2048
    assert [o[0] for o in SETTINGS["led"]["output"][2]["options"]] == ["mono", "rgb"]
    assert SETTINGS["led"]["enabled"][2]["help"] == "Turn the LED on or off without changing its settings"


def test_uptime_help_and_phone_pattern():
    assert "3 seconds" in STATUS["device"]["uptime"][2]["help"]
    phone = SETTINGS["owner"]["phone"][2]
    assert phone["attrs"]["inputmode"] == "tel"
    assert phone["attrs"]["pattern"] == "[0-9+()\\-]{7,20}"
    assert phone["attrs"]["maxlength"] == 20


def make_ctx():
    sent = []
    log = []
    broadcasts = []

    async def message(level, text):
        sent.append((level, text))
        log.append(("message", level, text))

    async def broadcast():
        broadcasts.append((
            SETTINGS["wifi"]["scan"][2].get("help"),
            SETTINGS["wifi"]["scan"][2].get("enabled"),
            SETTINGS["wifi"]["join"][2].get("enabled"),
        ))

    async def options(group, key, opts):
        log.append(("options", group, key, opts))

    ctx = demo_profile.DemoCtx({}, {}, {}, message, broadcast,
                               lambda v: None, options)
    ctx.log = log
    ctx.broadcasts = broadcasts
    return ctx, sent


@pytest.fixture(autouse=True)
def fast_join(monkeypatch):
    monkeypatch.setattr(demo_profile, "COUNTDOWN_STEP", 0)
    monkeypatch.setattr(demo_profile, "JOIN_DELAY", 0)
    monkeypatch.setattr(demo_profile, "SCAN_DELAY", 0)
    monkeypatch.setattr(demo_profile, "SCAN_COOLDOWN", 0)


def seeded():
    demo = demo_profile.DemoRuntime()
    ctx, sent = make_ctx()
    demo.seed(ctx.nvs, ctx.applied, ctx.status)
    return demo, ctx, sent


def test_apply_stores_password():
    demo, ctx, _ = seeded()
    value, msg = demo.apply("wifi.password", "secret123", ctx)
    assert value == "secret123"
    assert msg is None
    ctx.applied["wifi.password"] = value
    assert demo.password == "secret123"

    # Missing sentinel and empty string keep; short/too-long keep.
    value, msg = demo.apply("wifi.password", demo_profile._MISSING, ctx)
    assert value == "secret123"
    value, msg = demo.apply("wifi.password", "", ctx)
    assert value == "secret123"
    value, msg = demo.apply("wifi.password", "short", ctx)
    assert value == "secret123"
    value, msg = demo.apply("wifi.password", "x" * 64, ctx)
    assert value == "secret123"
    assert msg is None
    assert demo.password == "secret123"

    # Explicit None clears.
    value, msg = demo.apply("wifi.password", None, ctx)
    assert value == ""
    assert msg is None
    assert demo.password == ""

    # Any other JSON type is rejected.
    with pytest.raises(ValueError):
        demo.apply("wifi.password", 123, ctx)


def test_seed_uses_applied_password():
    demo = demo_profile.DemoRuntime()
    ctx, _ = make_ctx()
    ctx.applied["wifi.password"] = "homenet-pass"
    demo.seed(ctx.nvs, ctx.applied, ctx.status)
    assert demo.password == "homenet-pass"
    assert ctx.applied["wifi.password"] == "homenet-pass"
    assert ctx.nvs["wifi.password"] == "homenet-pass"


def test_save_password_missing_vs_null_and_reject():
    async def run():
        demo, ctx, _ = seeded()
        await demo.save({"wifi": {
            "password": ["password", "Password", {"value": "secret123"}],
        }}, ctx)
        assert demo.password == "secret123"
        assert ctx.applied["wifi.password"] == "secret123"

        # Missing value key and empty string keep the stored secret.
        await demo.save({"wifi": {
            "password": ["password", "Password", {}],
        }}, ctx)
        assert demo.password == "secret123"
        assert ctx.applied["wifi.password"] == "secret123"
        await demo.save({"wifi": {
            "password": ["password", "Password", {"value": ""}],
        }}, ctx)
        assert ctx.applied["wifi.password"] == "secret123"

        # Explicit None clears.
        await demo.save({"wifi": {
            "password": ["password", "Password", {"value": None}],
        }}, ctx)
        assert demo.password == ""
        assert ctx.applied["wifi.password"] == ""

        # Invalid type rejects and aborts before later fields.
        with pytest.raises(ValueError):
            await demo.save({"wifi": {
                "password": ["password", "Password", {"value": [1]}],
            }, "owner": {
                "email": ["email", "Email", {"value": "later@example.com"}],
            }}, ctx)
        assert ctx.applied["owner.email"] == ""
        assert demo.password == ""

    asyncio.run(run())


def test_demo_server_password_wire_and_clear():
    env = dict(os.environ, PARASOL_DEMO="1")
    code = """
from fastapi.testclient import TestClient
from test_server.main import app
with TestClient(app) as c:
    d = c.get('/api/settings').json()['wifi']['password'][2]
    assert d['set'] is False and 'value' not in d, d
    assert d['help'] == '8–63 characters; stored write-only; type to replace', d
    with c.websocket_connect('/api/events') as ws:
        assert ws.receive_json()['type'] == 'status'
        init = ws.receive_json()
        assert init['data']['wifi']['password'][2]['set'] is False
        ws.send_json({'action': 'apply', 'i': 1, 'data': {
            'wifi': {'password': ['password', 'Password', {'value': 'secret123'}]}
        }})
        ack = ws.receive_json()
        assert ack['d']['wifi.password'] is True, ack
        pushed = ws.receive_json()
        pw = pushed['data']['wifi']['password'][2]
        assert pw['set'] is True and 'value' not in pw, pw
        assert 'secret123' not in str(pushed)
        # Missing value keeps.
        ws.send_json({'action': 'apply', 'i': 2, 'data': {
            'wifi': {'password': ['password', 'Password', {}]}
        }})
        ack = ws.receive_json()
        assert ack['d']['wifi.password'] is True, ack
        # Explicit null clears.
        ws.send_json({'action': 'apply', 'i': 3, 'data': {
            'wifi': {'password': ['password', 'Password', {'value': None}]}
        }})
        ack = ws.receive_json()
        assert ack['d']['wifi.password'] is False, ack
        pushed = ws.receive_json()
        assert pushed['data']['wifi']['password'][2]['set'] is False
"""
    subprocess.run([sys.executable, "-c", code], cwd=ROOT, env=env, check=True)


def test_status_rssi_drifts():
    demo, ctx, _ = seeded()
    demo.wifi = "Connected"
    values = {demo.status()["rssi"] for _ in range(4)}
    assert len(values) > 1
    assert all(-58 <= v <= -52 for v in values)


def test_status_rssi_is_zero_when_not_connected():
    demo, ctx, _ = seeded()
    demo.wifi = "Failed: not found"
    assert demo.status()["rssi"] == 0


def test_status_shape_is_stable():
    demo, ctx, _ = seeded()
    s = demo.status()
    assert set(s) == {"wifi", "home_ip", "rssi", "heap"}
    assert s["heap"] == "180 KB"


def test_apply_inactive_pin_discards():
    demo, ctx, _ = seeded()
    ctx.applied["led.output"] = "mono"
    ctx.applied["led.rgb_pin"] = 4
    value, msg = demo.apply("led.rgb_pin", 5, ctx)
    assert value == 4
    assert msg


def test_join_button_joins_and_unknown_password_fails():
    async def run(ssid):
        demo, ctx, sent = seeded()
        body = {"wifi": {"ssid": ["text", "SSID", {"value": ssid}]}}
        if ssid:
            body["wifi"]["password"] = ["password", "Password", {"value": "homepass"}]
        await demo.save(body, ctx)
        assert ctx.status["device.wifi"] == "Idle"
        assert await demo.press("wifi", "join", ctx) == "ok"
        if ssid:
            assert SETTINGS["wifi"]["join"][2]["enabled"] is False
        await demo.wait_idle()
        assert SETTINGS["wifi"]["join"][2]["enabled"] is True
        return ctx, sent

    ctx, sent = asyncio.run(run("Neighbours Wi-Fi"))
    assert ctx.status["device.wifi"] == "Failed: authentication"
    assert ("warning", "Wi-Fi failed: authentication — check the password") in sent

    ctx, _ = asyncio.run(run("Home2G"))
    assert ctx.status["device.wifi"] == "Connected"
    assert ctx.status["device.home_ip"] == "192.168.1.42"

    ctx, _ = asyncio.run(run(""))
    assert ctx.status["device.wifi"] == "Idle"
    assert "wifi.ssid" in ctx.applied
    assert ctx.applied["wifi.password"] == ""


def test_join_uses_current_unsaved_credentials():
    async def run():
        demo, ctx, _ = seeded()
        ctx.applied["wifi.ssid"] = "Home2G"
        demo.password = "homepass"
        assert demo.saved.get("wifi.ssid", "") == ""
        assert await demo.press("wifi", "join", ctx) == "ok"
        await demo.wait_idle()
        assert ctx.status["device.wifi"] == "Connected"
        assert demo.saved.get("wifi.ssid", "") == ""
    asyncio.run(run())


def test_scan_button_populates_options_and_cooldown_disables():
    async def run():
        demo, ctx, sent = seeded()
        assert await demo.press("wifi", "scan", ctx) == "ok"
        assert SETTINGS["wifi"]["scan"][2]["enabled"] is False
        assert await demo.press("wifi", "scan", ctx) in ("disabled", "busy")
        await demo.wait_idle()
        opts = SETTINGS["wifi"]["ssid"][2]["options"]
        assert [o[0] for o in opts] == ["HomeNet", "CafeGuest", "Neighbours Wi-Fi"]
        assert SETTINGS["wifi"]["scan"][2]["enabled"] is True
        assert any("Found 3 networks" in text for _, text in sent)
        assert await demo.press("wifi", "scan", ctx) == "ok"
        await demo.wait_idle()
    asyncio.run(run())


def test_scan_sends_explicit_options_before_found_on_every_scan():
    async def run():
        demo, ctx, _ = seeded()
        expected = [list(p) for p in demo_profile.SCAN_NAMES]
        for _ in range(2):
            assert await demo.press("wifi", "scan", ctx) == "ok"
            await demo.wait_idle()
        events = [e for e in ctx.log if e[0] in ("options", "message")]
        assert events == [
            ("options", "wifi", "ssid", expected),
            ("message", "info", "Found 3 networks"),
            ("options", "wifi", "ssid", expected),
            ("message", "info", "Found 3 networks"),
        ]
    asyncio.run(run())


def test_scan_and_join_mutually_exclude():
    async def run():
        demo, ctx, _ = seeded()
        assert await demo.press("wifi", "scan", ctx) == "ok"
        assert SETTINGS["wifi"]["scan"][2]["enabled"] is False
        assert SETTINGS["wifi"]["join"][2]["enabled"] is False
        assert await demo.press("wifi", "join", ctx) in ("disabled", "busy")
        await demo.wait_idle()
        assert SETTINGS["wifi"]["scan"][2]["enabled"] is True
        assert SETTINGS["wifi"]["join"][2]["enabled"] is True

        ctx.applied["wifi.ssid"] = "HomeNet"
        demo.password = "homepass"
        assert await demo.press("wifi", "join", ctx) == "ok"
        assert SETTINGS["wifi"]["join"][2]["enabled"] is False
        assert SETTINGS["wifi"]["scan"][2]["enabled"] is False
        assert await demo.press("wifi", "scan", ctx) in ("disabled", "busy")
        await demo.wait_idle()
        assert SETTINGS["wifi"]["scan"][2]["enabled"] is True
        assert SETTINGS["wifi"]["join"][2]["enabled"] is True
        assert ctx.status["device.wifi"] == "Connected"
    asyncio.run(run())


def test_scan_cooldown_disables_join_and_keeps_countdown_help(monkeypatch):
    real_sleep = asyncio.sleep

    async def fake_sleep(_delay):
        await real_sleep(0)

    monkeypatch.setattr(demo_profile.asyncio, "sleep", fake_sleep)
    monkeypatch.setattr(demo_profile, "SCAN_COOLDOWN", 3.0)

    async def run():
        demo, ctx, _ = seeded()
        assert await demo.press("wifi", "scan", ctx) == "ok"
        await demo.wait_idle()
        helps = [b[0] for b in ctx.broadcasts]
        assert "Try again in 3 s" in helps
        assert "Try again in 2 s" in helps
        assert "Try again in 1 s" in helps
        cooldown = [b for b in ctx.broadcasts
                    if b[0] and b[0].startswith("Try again in")]
        assert cooldown
        assert all(b[1] is False and b[2] is False for b in cooldown)
        assert SETTINGS["wifi"]["scan"][2]["enabled"] is True
        assert SETTINGS["wifi"]["join"][2]["enabled"] is True
        assert SETTINGS["wifi"]["scan"][2]["help"] == \
            demo_profile.BUTTON_DEFAULTS["wifi.scan"]["help"]
    asyncio.run(run())


def test_completed_scan_and_join_tasks_clear_references():
    async def run():
        demo, ctx, _ = seeded()
        assert await demo.press("wifi", "scan", ctx) == "ok"
        await demo._scan_task
        assert demo._scan_task is None
        assert await demo.press("wifi", "scan", ctx) == "ok"
        await demo._scan_task
        ctx.applied["wifi.ssid"] = "HomeNet"
        demo.password = "homepass"
        assert await demo.press("wifi", "join", ctx) == "ok"
        await demo._join_task
        assert demo._join_task is None
        assert await demo.press("wifi", "join", ctx) == "ok"
        await demo._join_task
    asyncio.run(run())


def test_cancel_during_scan_start_broadcast_does_not_resurrect_task():
    async def run():
        demo, ctx, sent = seeded()
        entered = asyncio.Event()
        release = asyncio.Event()

        async def slow_broadcast():
            entered.set()
            await release.wait()

        ctx.broadcast = slow_broadcast
        press = asyncio.create_task(demo.press("wifi", "scan", ctx))
        await entered.wait()
        await demo.reset(ctx)
        release.set()
        await press
        await asyncio.sleep(0)
        assert demo._scan_task is None
        assert demo._scanning is False
        assert SETTINGS["wifi"]["ssid"][2]["options"] == []
        assert not any("Found" in text for _, text in sent)
    asyncio.run(run())


def test_cancel_during_join_start_broadcast_does_not_resurrect_task():
    async def run():
        demo, ctx, sent = seeded()
        ctx.applied["wifi.ssid"] = "HomeNet"
        demo.password = "homepass"
        entered = asyncio.Event()
        release = asyncio.Event()

        async def slow_broadcast():
            entered.set()
            await release.wait()

        ctx.broadcast = slow_broadcast
        press = asyncio.create_task(demo.press("wifi", "join", ctx))
        await entered.wait()
        await demo.reset(ctx)
        release.set()
        await press
        await asyncio.sleep(0)
        assert demo._join_task is None
        assert demo.wifi == "Idle"
        assert not any("Connected to" in text for _, text in sent)
    asyncio.run(run())


def test_reset_cancels_scan_and_restores_controls(monkeypatch):
    monkeypatch.setattr(demo_profile, "SCAN_DELAY", 5.0)

    async def run():
        demo, ctx, sent = seeded()
        SETTINGS["wifi"]["ssid"][2]["options"] = [["Old", "Old"]]
        assert await demo.press("wifi", "scan", ctx) == "ok"
        await asyncio.sleep(0)
        task = demo._scan_task
        assert task is not None and not task.done()
        await demo.reset(ctx)
        assert task.cancelled()
        assert demo._scan_task is None
        assert demo._scanning is False
        assert SETTINGS["wifi"]["scan"][2] == demo_profile.BUTTON_DEFAULTS["wifi.scan"]
        assert SETTINGS["wifi"]["join"][2] == demo_profile.BUTTON_DEFAULTS["wifi.join"]
        assert SETTINGS["wifi"]["ssid"][2]["options"] == []
        assert any("Changes discarded" in text for _, text in sent)
    asyncio.run(run())


def test_save_alone_does_not_start_join():
    async def run():
        demo, ctx, sent = seeded()
        demo.wifi, demo.home_ip, demo.rssi = "Idle", "—", 0
        demo._sync_status(ctx)
        await demo.save({"wifi": {
            "ssid": ["text", "SSID", {"value": "HomeNet"}],
            "password": ["password", "Password", {"value": "homepass"}],
        }}, ctx)
        assert demo._join_task is None
        assert demo.wifi == "Idle"
        assert not any("Joining" in text for _, text in sent)
        assert await demo.press("wifi", "join", ctx) == "ok"
        await demo.wait_idle()
        assert demo.wifi == "Connected"
    asyncio.run(run())


def test_save_empty_ssid_cancels_scan_and_join(monkeypatch):
    monkeypatch.setattr(demo_profile, "SCAN_DELAY", 5.0)
    monkeypatch.setattr(demo_profile, "COUNTDOWN_STEP", 5.0)

    async def run_scan():
        demo, ctx, _ = seeded()
        assert await demo.press("wifi", "scan", ctx) == "ok"
        await asyncio.sleep(0)
        task = demo._scan_task
        assert task is not None and not task.done()
        await demo.save({"wifi": {
            "ssid": ["text", "SSID", {"value": ""}],
        }}, ctx)
        assert task.cancelled()
        assert demo._scan_task is None
        assert demo._scanning is False
        assert SETTINGS["wifi"]["ssid"][2]["options"] == []
        assert SETTINGS["wifi"]["scan"][2] == \
            demo_profile.BUTTON_DEFAULTS["wifi.scan"]
        assert SETTINGS["wifi"]["join"][2] == \
            demo_profile.BUTTON_DEFAULTS["wifi.join"]
        assert demo.password == ""
        assert ctx.applied["wifi.password"] == ""
        assert ctx.status["device.wifi"] == "Idle"

    async def run_join():
        demo, ctx, _ = seeded()
        ctx.applied["wifi.ssid"] = "HomeNet"
        demo.password = "homepass"
        assert await demo.press("wifi", "join", ctx) == "ok"
        await asyncio.sleep(0)
        task = demo._join_task
        assert task is not None and not task.done()
        await demo.save({"wifi": {
            "ssid": ["text", "SSID", {"value": ""}],
        }}, ctx)
        assert task.cancelled()
        assert demo._join_task is None
        assert SETTINGS["wifi"]["scan"][2] == \
            demo_profile.BUTTON_DEFAULTS["wifi.scan"]
        assert SETTINGS["wifi"]["join"][2] == \
            demo_profile.BUTTON_DEFAULTS["wifi.join"]
        assert ctx.status["device.wifi"] == "Idle"

    asyncio.run(run_scan())
    asyncio.run(run_join())


def test_save_during_join_does_not_snapshot_joining_for_reset(monkeypatch):
    monkeypatch.setattr(demo_profile, "COUNTDOWN_STEP", 5.0)

    async def run():
        demo, ctx, _ = seeded()
        ctx.applied["wifi.ssid"] = "HomeNet"
        demo.password = "homepass"
        assert await demo.press("wifi", "join", ctx) == "ok"
        await asyncio.sleep(0)
        assert demo.wifi == "Joining"
        await demo.save({"owner": {
            "email": ["email", "Email", {"value": "mid@example.com"}],
        }}, ctx)
        assert demo.saved_wifi[0] != "Joining"
        await demo.reset(ctx)
        assert demo._join_task is None
        assert ctx.status["device.wifi"] == "Idle"
        assert ctx.status["device.home_ip"] == "—"

    asyncio.run(run())


def test_reboot_cancels_scan_and_join_and_restores_controls(monkeypatch):
    monkeypatch.setattr(demo_profile, "SCAN_DELAY", 5.0)
    monkeypatch.setattr(demo_profile, "COUNTDOWN_STEP", 5.0)

    async def run_scan():
        demo, ctx, _ = seeded()
        SETTINGS["wifi"]["ssid"][2]["options"] = [["Old", "Old"]]
        assert await demo.press("wifi", "scan", ctx) == "ok"
        await asyncio.sleep(0)
        task = demo._scan_task
        assert task is not None and not task.done()
        await demo.reboot(ctx)
        assert task.cancelled()
        assert demo._scan_task is None
        assert demo._scanning is False
        assert SETTINGS["wifi"]["ssid"][2]["options"] == []
        assert SETTINGS["wifi"]["scan"][2] == \
            demo_profile.BUTTON_DEFAULTS["wifi.scan"]
        assert SETTINGS["wifi"]["join"][2] == \
            demo_profile.BUTTON_DEFAULTS["wifi.join"]

    async def run_join():
        demo, ctx, _ = seeded()
        ctx.applied["wifi.ssid"] = "HomeNet"
        demo.password = "homepass"
        assert await demo.press("wifi", "join", ctx) == "ok"
        await asyncio.sleep(0)
        task = demo._join_task
        assert task is not None and not task.done()
        await demo.reboot(ctx)
        assert task.cancelled()
        assert demo._join_task is None
        assert SETTINGS["wifi"]["scan"][2] == \
            demo_profile.BUTTON_DEFAULTS["wifi.scan"]
        assert SETTINGS["wifi"]["join"][2] == \
            demo_profile.BUTTON_DEFAULTS["wifi.join"]
        assert ctx.status["device.wifi"] == "Idle"

    asyncio.run(run_scan())
    asyncio.run(run_join())


def test_reset_cancels_join_and_restores_controls(monkeypatch):
    monkeypatch.setattr(demo_profile, "COUNTDOWN_STEP", 5.0)

    async def run():
        demo, ctx, sent = seeded()
        ctx.applied["wifi.ssid"] = "HomeNet"
        demo.password = "homepass"
        SETTINGS["wifi"]["ssid"][2]["options"] = [["Old", "Old"]]
        assert await demo.press("wifi", "join", ctx) == "ok"
        await asyncio.sleep(0)
        task = demo._join_task
        assert task is not None and not task.done()
        await demo.reset(ctx)
        assert task.cancelled()
        assert demo._join_task is None
        assert SETTINGS["wifi"]["scan"][2] == demo_profile.BUTTON_DEFAULTS["wifi.scan"]
        assert SETTINGS["wifi"]["join"][2] == demo_profile.BUTTON_DEFAULTS["wifi.join"]
        assert SETTINGS["wifi"]["ssid"][2]["options"] == []
        assert ctx.status["device.wifi"] == "Idle"
        assert any("Changes discarded" in text for _, text in sent)
    asyncio.run(run())


def test_join_reports_missing_ssid_and_password():
    async def run():
        demo, ctx, sent = seeded()
        assert await demo.press("wifi", "join", ctx) == "ok"
        assert sent[-1] == ("warning", "Enter a Wi-Fi network")
        assert demo._join_task is None
        assert SETTINGS["wifi"]["join"][2]["enabled"] is True
        assert SETTINGS["wifi"]["scan"][2]["enabled"] is True

        ctx.applied["wifi.ssid"] = "HomeNet"
        demo.password = ""
        assert await demo.press("wifi", "join", ctx) == "ok"
        assert sent[-1] == ("warning", "Enter a Wi-Fi password")
        assert demo._join_task is None
        assert SETTINGS["wifi"]["join"][2]["enabled"] is True
        assert SETTINGS["wifi"]["scan"][2]["enabled"] is True
    asyncio.run(run())


def test_empty_ssid_clears_applied_password():
    async def run():
        demo, ctx, _ = seeded()
        await demo.save({"wifi": {"ssid": ["text", "SSID", {"value": ""}]}}, ctx)
        assert demo.password == ""
        assert ctx.applied["wifi.password"] == ""
        assert ctx.status["device.wifi"] == "Idle"
    asyncio.run(run())


def test_save_snapshots_before_join_when_message_awaits():
    async def run():
        demo, ctx, sent = seeded()

        async def slow_message(level, text):
            sent.append((level, text))
            await asyncio.sleep(0)

        ctx.message = slow_message
        ctx.applied["demo.level"] = "info"
        ctx.applied["demo.text"] = "wait"
        await demo.save({"wifi": {
            "ssid": ["text", "SSID", {"value": "HomeNet2"}],
            "password": ["password", "Password", {"value": "homepass"}],
        }}, ctx)
        assert demo.saved_wifi == ("Idle", "—", 0)
        assert demo.saved["wifi.ssid"] == "HomeNet2"
        assert await demo.press("wifi", "join", ctx) == "ok"
        await demo.wait_idle()
        assert demo.wifi == "Connected"
        await demo.reset(ctx)
        assert ctx.status["device.wifi"] == "Idle"
        assert ("info", "Changes discarded — Reset is not a factory reset") in sent
    asyncio.run(run())


def test_reboot_restores_saved_snapshot():
    async def run():
        demo, ctx, _ = seeded()
        await demo.save({"owner": {"email": ["email", "Email", {"value": "saved@example.com"}]}}, ctx)
        ctx.applied["owner.email"] = "unsaved@example.com"
        await demo.reboot(ctx)
        assert ctx.applied["owner.email"] == "saved@example.com"
    asyncio.run(run())


def test_demo_message_fires_on_save():
    async def run():
        demo, ctx, sent = seeded()
        ctx.applied["demo.text"] = "Boom"
        await demo.save({"demo": {"level": ["radio", "Message level", {"value": "warning"}]}}, ctx)
        assert ("warning", "Boom") in sent
        assert ctx.applied["demo.level"] == "warning"
    asyncio.run(run())


def test_demo_message_none_is_silent():
    async def run():
        demo, ctx, sent = seeded()
        await demo.save({"demo": {"level": ["radio", "Message level", {"value": "none"}]}}, ctx)
        assert sent == []
    asyncio.run(run())


def test_demo_change_simulates_and_resets():
    async def run():
        demo, ctx, sent = seeded()
        old = ctx.applied["owner.email"]
        ctx.applied["demo.change"] = True
        await demo.save({"demo": {"change": ["checkbox", "Simulate server change", {"value": True}]}}, ctx)
        assert ctx.applied["demo.change"] is False
        assert ctx.applied["owner.email"] != old
        assert any("server change" in text.lower() for _, text in sent)
        await demo.reset(ctx)
        assert ctx.applied["owner.email"] == old
        assert ctx.applied["demo.change"] is False
    asyncio.run(run())


def test_upload_save_reset_note():
    async def run():
        demo, ctx, sent = seeded()
        saved_note = ctx.applied["file.contents"]
        await demo.upload_end("notes.txt", b"hello", ctx)
        assert ctx.applied["file.contents"] == "hello"
        assert ctx.applied["file.notes"] == "notes.txt (pending)"
        await demo.reset(ctx)
        assert ctx.applied["file.contents"] == saved_note
        await demo.upload_end("notes.txt", b"hello", ctx)
        await demo.save({"file": {"contents": ["textarea", "Contents", {"value": "hello"}]}}, ctx)
        assert ctx.applied["file.notes"] == "notes.txt"
        await demo.reset(ctx)
        assert ctx.applied["file.contents"] == "hello"

    asyncio.run(run())


ROOT = Path(__file__).resolve().parents[1]

CHECK = (
    "from fastapi.testclient import TestClient\n"
    "from test_server.main import app\n"
    "d = TestClient(app).get('/api/settings').json()\n"
)


def test_demo_mode_switches_the_schema():
    env = dict(os.environ, PARASOL_DEMO="1")
    code = CHECK + "assert 'led' in d and 'mqtt' not in d, d.keys()\n"
    subprocess.run([sys.executable, "-c", code], cwd=ROOT, env=env, check=True)


def test_default_mode_keeps_the_schema():
    env = {k: v for k, v in os.environ.items() if k != "PARASOL_DEMO"}
    code = CHECK + "assert 'mqtt' in d and 'led' not in d, d.keys()\n"
    subprocess.run([sys.executable, "-c", code], cwd=ROOT, env=env, check=True)


def test_reset_demo_endpoint_resets_runtime_and_stores():
    env = dict(os.environ, PARASOL_DEMO="1")
    code = (
        "from fastapi.testclient import TestClient\n"
        "from test_server.main import app\n"
        "with TestClient(app) as c:\n"
        "    r = c.post('/api/settings/save', json={'owner': {'email': ['email', 'Email', {'value': 'x@y.z'}]}})\n"
        "    assert r.status_code == 200\n"
        "    assert c.get('/api/settings').json()['owner']['email'][2]['value'] == 'x@y.z'\n"
        "    r = c.post('/api/test/reset-demo')\n"
        "    assert r.status_code == 200\n"
        "    d = c.get('/api/settings').json()\n"
        "    assert d['owner']['email'][2]['value'] == ''\n"
        "    assert d['demo']['level'][2]['value'] == 'none'\n"
    )
    subprocess.run([sys.executable, "-c", code], cwd=ROOT, env=env, check=True)


def test_reset_demo_endpoint_404_without_demo():
    env = {k: v for k, v in os.environ.items() if k != "PARASOL_DEMO"}
    code = (
        "from fastapi.testclient import TestClient\n"
        "from test_server.main import app\n"
        "assert TestClient(app).post('/api/test/reset-demo').status_code == 404\n"
    )
    subprocess.run([sys.executable, "-c", code], cwd=ROOT, env=env, check=True)


def test_preview_schema_matches_shared_json_without_overlay():
    code = """
import json
from pathlib import Path
from test_server import demo_profile
raw = json.loads(Path('test_server/demo_schema.json').read_text())
assert demo_profile.SETTINGS == raw['settings']
assert demo_profile.STATUS == raw['status']
wifi = demo_profile.SETTINGS['wifi']
assert list(wifi) == ['label', 'ssid', 'scan', 'password', 'join', 'auto_join']
assert wifi['ssid'][2]['value'] == '' and wifi['ssid'][2]['options'] == []
assert wifi['password'][2]['value'] == ''
assert wifi['scan'][1:] == ['Scan', {
    'enabled': True, 'variant': 'secondary',
    'help': 'Find nearby 2.4 GHz networks'}]
assert wifi['join'][1:] == ['Join', {
    'enabled': True, 'help': 'Connect using the SSID and password above'}]
"""
    env = dict(os.environ, PARASOL_DEMO="1")
    subprocess.run([sys.executable, "-c", code], cwd=ROOT, env=env, check=True)


def test_ws_apply_ignores_button_entries():
    env = dict(os.environ, PARASOL_DEMO="1")
    code = """
from fastapi.testclient import TestClient
from test_server.main import app
with TestClient(app) as c:
    with c.websocket_connect('/api/events') as ws:
        assert ws.receive_json()['type'] == 'status'
        assert ws.receive_json()['type'] == 'settings'
        ws.send_json({'action': 'apply', 'i': 1, 'data': {
            'wifi': {'scan': ['button', 'Scan', {'enabled': False}]}
        }})
        while True:
            msg = ws.receive_json()
            if msg.get('type') == 'ack':
                break
    settings = c.get('/api/settings').json()
    assert settings['_meta']['dirty'] is False, settings['_meta']
    assert 'value' not in settings['wifi']['scan'][2], settings['wifi']['scan']
"""
    subprocess.run([sys.executable, "-c", code], cwd=ROOT, env=env, check=True)
