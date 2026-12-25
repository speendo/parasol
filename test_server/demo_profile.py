"""Demo profile: the shared schema plus the preview's simulated device.

The JSON is wire-shaped (the test server's own SETTINGS/STATUS format) so the
static showcase can reuse it. The firmware remains the source of truth; the
drift guard compares the example against this file.

`DemoRuntime` is deliberately framework-free: the test server passes in a
`DemoCtx` (the live stores and async hooks), and the tests drive it directly.
"""
import asyncio
import json
from pathlib import Path

_raw = json.loads((Path(__file__).with_name("demo_schema.json")).read_text())
SETTINGS = _raw["settings"]
STATUS = _raw["status"]

BUTTON_DEFAULTS = {}
for _gid, _fields in SETTINGS.items():
    for _key, _def in _fields.items():
        if isinstance(_def, list) and _def and _def[0] == "button":
            BUTTON_DEFAULTS[_gid + "." + _key] = dict(_def[2])

SCAN_NAMES = [
    ("HomeNet", "HomeNet (-48 dBm)"),
    ("CafeGuest", "CafeGuest (-67 dBm)"),
    ("Neighbours Wi-Fi", "Neighbours Wi-Fi (-80 dBm)"),
]
FAIL_NAMES = {"neighbours wi-fi"}

_MISSING = object()
PASS_MIN = 8
PASS_MAX = 63


def parse_password_opts(opts):
    """Interpret password field opts using key presence, never .get()."""
    if not isinstance(opts, dict) or "value" not in opts:
        return "keep", _MISSING
    value = opts["value"]
    if value is None:
        return "clear", None
    if isinstance(value, str):
        if value == "":
            return "keep", _MISSING
        return "set", value
    return "reject", None


COUNTDOWN_STEP = 1.0
JOIN_DELAY = 1.5
SCAN_DELAY = 0.5
SCAN_COOLDOWN = 3.0
HOME_IP = "192.168.1.42"
FAILED_AUTH = "Failed: authentication"


class DemoCtx:
    """The live stores and async hooks the runtime operates on."""

    def __init__(self, nvs, applied, status, message, broadcast, set_dirty,
                 options=None):
        self.nvs = nvs
        self.applied = applied
        self.status = status
        self.message = message
        self.broadcast = broadcast
        self.set_dirty = set_dirty
        self.options = options or _noop


class DemoRuntime:
    def __init__(self):
        self.password = ""
        self.saved = {}
        self.saved_password = ""
        self.saved_wifi = ("Idle", "—", 0)
        self.wifi = "Idle"
        self.home_ip = "—"
        self.rssi = 0
        self._join_task = None
        self._scan_task = None
        self._scanning = False
        self._join_starting = False
        self._scan_gen = 0
        self._join_gen = 0
        self._tick = 0
        self._change_count = 0

    # ── seed / state ────────────────────────────────────────────

    def seed(self, nvs, applied, status):
        self._reset_controls()
        for group_id, fields in SETTINGS.items():
            for key, field_def in fields.items():
                if key == "label" or field_def[0] == "button":
                    continue
                store_key = group_id + "." + key
                value = field_def[2].get("value", "")
                if field_def[0] == "password":
                    existing = applied.get(store_key)
                    if isinstance(existing, str) and existing != "":
                        value = existing
                applied[store_key] = value
                nvs[store_key] = value
        for group_id, fields in STATUS.items():
            for key, field_def in fields.items():
                if key == "label":
                    continue
                store_key = group_id + "." + key
                value = field_def[2].get("value")
                if value is not None:
                    status[store_key] = value
        secret = applied.get("wifi.password", "")
        self.password = secret if isinstance(secret, str) and secret != "" else ""
        self.wifi = STATUS["device"]["wifi"][2].get("value", "Idle")
        self.home_ip = STATUS["device"]["home_ip"][2].get("value", "—")
        self.rssi = STATUS["device"]["rssi"][2].get("value", 0)
        self._sync_status(DemoCtx(nvs, applied, status, _noop, _noop, _noop))
        self.saved = dict(applied)
        self.saved_password = self.password
        self.saved_wifi = (self.wifi, self.home_ip, self.rssi)

    def status(self):
        self._tick += 1
        if self.wifi == "Connected":
            rssi = -55 + ((self._tick * 5) % 7) - 3
        else:
            rssi = 0
        return {"wifi": self.wifi, "home_ip": self.home_ip,
                "rssi": rssi, "heap": "180 KB"}

    def apply(self, key, value, ctx):
        if key == "wifi.password":
            current = ctx.applied.get(key, "")
            if not isinstance(current, str) or current == "":
                current = self.password
            if value is _MISSING or value == "":
                return current, None
            if value is None:
                self.password = ""
                return "", None
            if not isinstance(value, str):
                raise ValueError("Invalid password")
            if len(value) < PASS_MIN or len(value) > PASS_MAX:
                return current, None
            self.password = value
            return value, None
        if key in ("led.mono_pin", "led.rgb_pin"):
            output = ctx.applied.get("led.output", "mono")
            inactive = ((key == "led.rgb_pin" and output == "mono") or
                        (key == "led.mono_pin" and output == "rgb"))
            if inactive and value != ctx.applied.get(key):
                target = "RGB" if output == "mono" else "Mono"
                return ctx.applied.get(key), (
                    "Switch LED output to %s to change this pin" % target)
        return value, None

    # ── save / upload / reset ──────────────────────────────────

    async def save(self, data, ctx):
        for group_id, fields in data.items():
            schema = SETTINGS.get(group_id)
            if not isinstance(schema, dict):
                continue
            for key, field_arr in fields.items():
                if key == "label" or key not in schema:
                    continue
                if schema[key][0] in ("file", "button"):
                    continue
                if not isinstance(field_arr, list) or len(field_arr) < 3:
                    continue
                store_key = group_id + "." + key
                opts = field_arr[2]
                if schema[key][0] == "password":
                    intent, value = parse_password_opts(opts)
                    if intent == "reject":
                        raise ValueError("Invalid password")
                elif isinstance(opts, dict):
                    value = opts.get("value")
                else:
                    value = None
                value, msg = self.apply(store_key, value, ctx)
                ctx.applied[store_key] = value
                if msg:
                    await ctx.message("info", msg)

        wifi = data.get("wifi")
        if isinstance(wifi, dict) and "ssid" in wifi:
            ssid = ctx.applied.get("wifi.ssid", "")
            if ssid == "":
                await self._cancel_tasks()
                self._reset_controls()
                self.password = ""
                ctx.applied["wifi.password"] = ""
                self.wifi, self.home_ip, self.rssi = "Idle", "—", 0
                self._sync_status(ctx)
                await ctx.message("info", "Wi-Fi cleared")

        if ctx.applied.get("file.contents") is not None:
            ctx.applied["file.notes"] = "notes.txt"

        level = ctx.applied.get("demo.level", "none")
        if level in ("info", "warning", "error"):
            text = ctx.applied.get("demo.text", "")
            if text:
                await ctx.message(level, text)

        simulate = ctx.applied.get("demo.change") is True
        if simulate:
            ctx.applied["demo.change"] = False

        self.saved = dict(ctx.applied)
        self.saved_password = self.password
        ctx.nvs.clear()
        ctx.nvs.update(self.saved)
        if self.wifi != "Joining":
            self.saved_wifi = (self.wifi, self.home_ip, self.rssi)

        if simulate:
            self._change_count += 1
            ctx.applied["owner.email"] = "changed%d@example.com" % self._change_count
            await ctx.message("info", "Simulated a server change to Owner email")
        return simulate

    async def upload_end(self, name, body, ctx):
        ctx.applied["file.contents"] = body.decode("utf-8", "replace")[:2048]
        ctx.applied["file.notes"] = "notes.txt (pending)"
        ctx.set_dirty(True)
        await ctx.broadcast()
        await ctx.message("info", "notes.txt uploaded — Save to keep")

    def _restore_saved(self, ctx):
        ctx.applied.clear()
        ctx.applied.update(self.saved)
        self.password = self.saved_password
        self.wifi, self.home_ip, self.rssi = self.saved_wifi
        self._sync_status(ctx)
        ctx.set_dirty(False)

    async def reset(self, ctx):
        await self._cancel_tasks()
        self._reset_controls()
        self._restore_saved(ctx)
        await ctx.message("info",
                          "Changes discarded — Reset is not a factory reset")

    async def reboot(self, ctx):
        await self._cancel_tasks()
        self._reset_controls()
        self._restore_saved(ctx)

    async def _cancel_tasks(self):
        tasks = [t for t in (self._join_task, self._scan_task)
                 if t is not None]
        self._cancel_join()
        self._cancel_scan()
        for task in tasks:
            try:
                await task
            except asyncio.CancelledError:
                pass

    async def wait_idle(self):
        for attr in ("_join_task", "_scan_task"):
            task = getattr(self, attr)
            if task is None:
                continue
            setattr(self, attr, None)
            try:
                await task
            except asyncio.CancelledError:
                pass

    # ── buttons / scan / join ─────────────────────────────────

    def _reset_controls(self):
        for sk, opts in BUTTON_DEFAULTS.items():
            group, key = sk.split(".", 1)
            SETTINGS[group][key][2] = dict(opts)
        SETTINGS["wifi"]["ssid"][2]["options"] = []

    def _restore_button(self, key):
        SETTINGS["wifi"][key][2] = dict(BUTTON_DEFAULTS["wifi." + key])

    def _restore_buttons(self):
        self._restore_button("scan")
        self._restore_button("join")

    def _set_button(self, group, key, **changes):
        opts = SETTINGS[group][key][2]
        opts.update(changes)

    def _task_running(self, attr):
        task = getattr(self, attr)
        if task is None:
            return False
        if task.done():
            setattr(self, attr, None)
            return False
        return True

    def _clear_task(self, attr, task):
        if getattr(self, attr) is task:
            setattr(self, attr, None)

    async def press(self, group, key, ctx):
        defn = SETTINGS.get(group, {}).get(key)
        if not isinstance(defn, list) or defn[0] != "button":
            return "unknown"
        if defn[2].get("enabled") is False:
            return "disabled"
        if group == "wifi" and key == "scan":
            if (self._scanning or self._task_running("_scan_task") or
                    self._task_running("_join_task")):
                return "busy"
            await self._start_scan(ctx)
            return "ok"
        if group == "wifi" and key == "join":
            if (self._task_running("_join_task") or
                    self._task_running("_scan_task") or self._scanning):
                return "busy"
            await self._start_join(ctx)
            return "ok"
        return "unknown"

    async def _start_scan(self, ctx):
        self._scan_gen += 1
        gen = self._scan_gen
        self._scanning = True
        self._set_button("wifi", "scan", enabled=False, help="Scanning…")
        self._set_button("wifi", "join", enabled=False)
        await ctx.broadcast()
        if gen != self._scan_gen or not self._scanning:
            return
        task = asyncio.create_task(self._scan(ctx))
        self._scan_task = task
        task.add_done_callback(lambda t: self._clear_task("_scan_task", t))

    async def _scan(self, ctx):
        try:
            await asyncio.sleep(SCAN_DELAY)
            options = [list(p) for p in SCAN_NAMES]
            SETTINGS["wifi"]["ssid"][2]["options"] = options
            await ctx.options("wifi", "ssid", options)
            await ctx.message("info", "Found %d networks" % len(options))
            remaining = SCAN_COOLDOWN
            while remaining > 0:
                secs = int(remaining + 0.999)
                self._set_button("wifi", "scan", enabled=False,
                                 help="Try again in %d s" % secs)
                await ctx.broadcast()
                step = min(1.0, remaining)
                await asyncio.sleep(step)
                remaining -= step
        finally:
            self._scanning = False
            self._restore_buttons()
        self._scan_task = None
        await ctx.broadcast()

    def _cancel_scan(self):
        self._scan_gen += 1
        task = self._scan_task
        active = task is not None or self._scanning
        if task is not None:
            task.cancel()
        self._scan_task = None
        self._scanning = False
        if active:
            self._restore_buttons()

    async def _start_join(self, ctx):
        ssid = ctx.applied.get("wifi.ssid", "")
        if not ssid:
            await ctx.message("warning", "Enter a Wi-Fi network")
            return
        if not self.password:
            await ctx.message("warning", "Enter a Wi-Fi password")
            return
        self._join_gen += 1
        gen = self._join_gen
        self._join_starting = True
        self._set_button("wifi", "join", enabled=False, help="Joining…")
        self._set_button("wifi", "scan", enabled=False)
        await ctx.broadcast()
        if gen != self._join_gen or not self._join_starting:
            return
        self._join_starting = False
        task = asyncio.create_task(
            self._join(ssid, self.password, ctx))
        self._join_task = task
        task.add_done_callback(lambda t: self._clear_task("_join_task", t))

    def _cancel_join(self):
        self._join_gen += 1
        task = self._join_task
        active = task is not None or self._join_starting
        self._join_starting = False
        if task is not None:
            task.cancel()
            self._join_task = None
        if active:
            self._restore_buttons()

    async def _join(self, ssid, password, ctx):
        try:
            self.wifi, self.home_ip, self.rssi = "Joining", "—", 0
            self._sync_status(ctx)
            await ctx.broadcast()
            for n in range(5, 0, -1):
                await ctx.message("info", "Joining %s in %d s…" % (ssid, n))
                await asyncio.sleep(COUNTDOWN_STEP)
            await asyncio.sleep(JOIN_DELAY)
            if password == "fail" or ssid.lower() in FAIL_NAMES:
                self.wifi, self.home_ip, self.rssi = FAILED_AUTH, "—", 0
                self._sync_status(ctx)
                await ctx.message("warning",
                                  "Wi-Fi failed: authentication — check the password")
            else:
                self.wifi, self.home_ip, self.rssi = "Connected", HOME_IP, -55
                self._sync_status(ctx)
                await ctx.message("info", "Connected to %s" % ssid)
        finally:
            self._restore_buttons()
        self._join_task = None
        await ctx.broadcast()

    def _sync_status(self, ctx):
        ctx.status["device.wifi"] = self.wifi
        ctx.status["device.home_ip"] = self.home_ip
        ctx.status["device.rssi"] = self.rssi


async def _noop(*args):
    pass
