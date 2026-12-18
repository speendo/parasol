# Client Fixes, 0.10 Prep, and Test-Server Preview — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the four `app.js` fixes, cut a minimal, hardware-smoked 0.10.0, and build the test-server preview so the demo's look and feel can be approved before firmware work.

**Architecture:** Three sequential slices on separate branches off `main`: client fixes in `app.js`, then the 0.10.0 release/docs, then a demo profile in the FastAPI test server fed by one shared JSON schema. The default test-server schema and the wire protocol do not change.

**Tech Stack:** vanilla client JS, vitest, Playwright, FastAPI + pytest, and the `espressif32@7.1.2` PlatformIO platform (the same pin as `tests/pio_smoke`) for the manual `prsl_stop()` sketch.

**Spec:** `docs/superpowers/specs/2026-11-29-demo-example-design.md`

## Global Constraints

- Node: `. ~/.nvm/nvm.sh && export PATH="/config/.nvm/versions/node/v24.17.0/bin:$PATH"`.
- Branch order: `feature/0.10-client-fixes` → merge → `release/0.10.0` → merge/tag → `feature/0.11-preview`.
- No wire-format, C API, or default test-server schema changes in this plan.
- After any `app.js` change, rebuild and commit `app.min.js` and `src/prsl_assets.c/h`; CI fails on stale assets.
- JS budget: the gzip delta against the pre-fix artifact must be **≤ +250 gzip**. The CHANGELOG's 23,289 raw / 7,992 gzip line is stale (the committed `app.min.js` measures ~23,303 raw / 8,009 gzip), so Task 5 records a fresh baseline before building instead of trusting that line. Raw size is informational; the spec caps gzip only.
- E2E setup: `npm test` needs the `.venv` and Playwright setup described in `AGENTS.md`. Run that setup once if `.venv` or Chromium is missing.
- The 0.10.0 tag waits for the manual hardware checklist in Task 10.
- Demo mode is opt-in with `PARASOL_DEMO=1`; the existing pytest and Playwright suites are the regression check for the default schema.
- The shared demo schema is `test_server/demo_schema.json`; the firmware and the drift guard are out of scope for this plan.

## Preflight

Merge the design + plan branch (`feature/0.11-demo-example`) to `main` first; this document and the spec live there. Every task below branches from `main` after that merge.

## Review Focus

- **Save after the change prompt:** Save must be disabled the moment `#server-changed` appears — both the external-change prompt and the conflict prompt — and enabled again after Load, Keep, or a hidden bar. A Save that stays enabled when the bar appears silently discards the upload; a stuck disabled Save is the other failure.
- **Reconnect status:** clearing the bar on `ws.onopen` must also reset the retry counter (`window.__test.wsRetries`), and must not erase a message that arrives after the open.
- **Range readout:** the number beside a range must match after initial load, Reset, and status/undo updates, not only after a user drag.
- **Reboot reconnect:** the 8 s reconnect must fire once and clear `rebooting`; it must not leave the page dead or open two sockets.
- **Demo isolation:** `PARASOL_DEMO` must not alter the default e2e schema, and masked passwords or inactive-pin edits must never reach the stored value.

---

## Phase A — Client fixes

Branch: `feature/0.10-client-fixes` off `main`. One PR. One commit per fix, plus the build commit.

### Task 1: Clear the reconnect error

**Files:**
- Modify: `app.js:255-266` (`connectWS`), the `__test` block around `app.js:1612-1642`
- Test: `tests/unit/app.test.js`

**Interfaces:**
- Consumes: existing `clearStatus()`, `onWSClose`, `connectWS`, `window.__test`.
- Produces: `ws.onopen` resets `wsRetries` and clears the status bar; `window.__test.wsRetries` exposes the counter.

- [ ] **Step 1: Write the failing test**

Add a `describe('reconnect status')` near the existing `beforeunload` WebSocket tests:

```js
describe('reconnect status', function () {
  var sock
  var realWS = window.WebSocket

  beforeEach(function () {
    window.__test.wsRetries = 0
    sock = { readyState: 1, close: vi.fn() }
    window.WebSocket = function () { return sock }
    window.connectWS()
  })

  afterEach(function () {
    window.disconnectWS()
    window.WebSocket = realWS
  })

  it('clears the connection error when the socket opens again', function () {
    sock.onclose()
    expect(window.__test.wsRetries).toBe(1)
    expect(document.getElementById('status-bar').textContent).toContain('Connection lost')
    sock.onopen()
    expect(window.__test.wsRetries).toBe(0)
    expect(document.getElementById('status-bar').textContent).toBe('')
    window.__test.receiveWSMessage({ data: JSON.stringify({ type: 'message', level: 'info', message: 'Saved' }) })
    expect(document.getElementById('status-bar').textContent).toContain('Saved')
  })
})
```

- [ ] **Step 2: Run it and verify it fails**

Run: `npx vitest run tests/unit/app.test.js -t "clears the connection error"`
Expected: FAIL, `window.__test.wsRetries` stays `0` after the close: the module counter is not exposed and `onopen` does not reset it.

- [ ] **Step 3: Implement**

Replace the empty handler:

```js
ws.onopen = function () { wsRetries = 0; clearStatus(); };
```

Add `wsRetries` to the `__test` block next to the other getters/setters:

```js
Object.defineProperty(window.__test, 'wsRetries', { get: function () { return wsRetries; }, set: function (v) { wsRetries = v; }, enumerable: true, configurable: true });
```

- [ ] **Step 4: Run the test and the full unit suite**

Run: `npx vitest run tests/unit/app.test.js -t "clears the connection error"` → PASS
Run: `npm run test:unit` → PASS

- [ ] **Step 5: Commit**

```bash
git add app.js tests/unit/app.test.js
git commit -m "fix: clear the reconnect error when the socket opens"
```

### Task 2: Sync the range readout after programmatic updates

**Files:**
- Modify: `app.js:119-150` (`populateFromGroups`)
- Test: `tests/unit/app.test.js`

**Interfaces:**
- Consumes: `createField`, `populateFromGroups`, `window.__test.groups`.
- Produces: any `type:range` input populated by code updates its sibling `<output>`.

- [ ] **Step 1: Write the failing test**

Add this test inside `describe('populateFromGroups')` (it clears the form first, so the describe's other inputs do not interfere):

```js
it('updates the range output when the value is populated', function () {
  document.querySelector('#config-form').innerHTML = ''
  var field = { key: 'brightness', type: 'range', label: 'Brightness',
    opts: { value: 6, attrs: { min: 0, max: 255 } } }
  var el = window.createField('led', field, 0)
  document.querySelector('#config-form').appendChild(el)
  field.opts.value = 42
  window.populateFromGroups([{ id: 'led', fields: [field] }])
  expect(el.querySelector('output').textContent).toBe('42')
})
```

- [ ] **Step 2: Run it and verify it fails**

Run: `npx vitest run tests/unit/app.test.js -t "updates the range output"`
Expected: FAIL, the output still shows the HTML default.

- [ ] **Step 3: Implement**

In `populateFromGroups`, after `el.value = ...`:

```js
if (el.type === 'range') {
  var out = el.parentNode.querySelector('output');
  if (out) out.textContent = el.value;
}
```

- [ ] **Step 4: Run the test and the full unit suite**

Run: `npx vitest run tests/unit/app.test.js -t "updates the range output"` → PASS
Run: `npm run test:unit` → PASS

- [ ] **Step 5: Commit**

```bash
git add app.js tests/unit/app.test.js
git commit -m "fix: keep the range readout in sync with its value"
```

### Task 3: Gate Save while the change prompt is open

**Files:**
- Modify: `app.js:160-169` (`updateUI`), `app.js:867-896` (`showExternalNotification`, `showConflictPrompt`, `hideNotification`)
- Test: `tests/unit/app.test.js`

**Interfaces:**
- Consumes: `onWSMessage`, `window.__test.receiveWSMessage`, `window.__test.groups`, `window.__test.dirty`, `window.__test.formInteracted`, `hideNotification`.
- Produces: `#btn-save-apply` is disabled whenever `#server-changed` is visible, because both show functions call `updateUI()`; `hideNotification()` calls `updateUI()` after hiding.

- [ ] **Step 1: Write the failing tests**

Add a new describe **after** `describe('updateUI')`. Do not add it inside that describe: its `beforeEach` sets a required, empty `wifi.ssid`, so `checkValidity()` would fail and Save would be hidden for the wrong reason.

```js
describe('server-change prompt gates Save', function () {
  beforeEach(function () {
    document.querySelector('#config-form').innerHTML = '<input name="wifi.ssid" value="old" />'
    window.__test.groups = [
      { id: 'wifi', fields: [{ key: 'ssid', type: 'text', label: 'SSID', opts: { value: 'old' } }] },
    ]
    window.__test.dirty = false
    window.__test.formInteracted = true
    window.__test.localUploading = false
    window.__test.serverUploading = false
    window.__test.inFlight = {}
    window.__test.pending = {}
    window.__test.recovering = {}
    window.__test.lastSent = {}
    document.getElementById('server-changed').hidden = true
  })

  afterEach(function () {
    window.hideNotification()
  })

  function push(value) {
    window.__test.receiveWSMessage({ data: JSON.stringify({
      type: 'settings',
      _meta: { dirty: true },
      data: { wifi: { ssid: ['text', 'SSID', { value: value }] } },
    }) })
  }

  it('disables Save while the external-change prompt is visible', function () {
    var save = document.getElementById('btn-save-apply')
    push('new')
    expect(document.getElementById('server-changed').hidden).toBe(false)
    expect(save.hidden).toBe(false)
    expect(save.disabled).toBe(true)
    window.hideNotification()
    expect(save.disabled).toBe(false)
  })

  it('disables Save while the conflict prompt is visible', function () {
    document.querySelector('[name="wifi.ssid"]').value = 'local'
    push('new')
    expect(document.getElementById('notif-keep-local').hidden).toBe(false)
    expect(document.getElementById('btn-save-apply').disabled).toBe(true)
  })
})
```

- [ ] **Step 2: Run them and verify they fail**

Run: `npx vitest run tests/unit/app.test.js -t "server-change prompt gates Save"`
Expected: FAIL, both `disabled` assertions read `false`: `onWSMessage` runs `updateUI()` before it shows the prompt, and the show functions never recompute the button.

- [ ] **Step 3: Implement**

In `updateUI`, replace the two Save assignments with:

```js
var bar = document.getElementById('server-changed');
var pendingChoice = bar && !bar.hidden;
btnSaveApply.hidden = !showBtn;
btnSaveApply.disabled = !showBtn || pendingChoice;
```

At the end of `showExternalNotification` (after `bar.hidden = false;`) and of `showConflictPrompt` (after `footer.classList.add('pending');`), call `updateUI();`.

In `hideNotification`, after hiding the bar and removing the class, call `updateUI();`.

- [ ] **Step 4: Run the tests and the full unit suite**

Run: `npx vitest run tests/unit/app.test.js -t "server-change prompt gates Save"` → PASS
Run: `npm run test:unit` → PASS

- [ ] **Step 5: Commit**

```bash
git add app.js tests/unit/app.test.js
git commit -m "fix: block Save while the server-change prompt is open"
```

### Task 4: Reconnect after a reboot

**Files:**
- Modify: `app.js:1198-1206` (reboot confirm handler), the `__test` block around `app.js:1612-1642`
- Test: `tests/unit/app.test.js`

**Interfaces:**
- Consumes: `rebooting`, `wsRetries`, `connectWS`.
- Produces: `scheduleRebootReconnect()` waits 8 s, clears `rebooting`, resets retries, calls `connectWS()`; exported as `window.__test.scheduleRebootReconnect`.

- [ ] **Step 1: Write the failing test**

Add this describe after the `reconnect status` describe. Timers and the socket mock are restored in `afterEach`, so a failed assertion cannot leave fake timers on for the rest of the file.

```js
describe('reboot reconnect', function () {
  var realWS
  beforeEach(function () {
    realWS = window.WebSocket
    vi.useFakeTimers()
  })
  afterEach(function () {
    window.disconnectWS()
    window.WebSocket = realWS
    window.__test.rebooting = false
    vi.useRealTimers()
  })

  it('reconnects once after a reboot delay', function () {
    var created = 0
    window.WebSocket = function () { created++; return { readyState: 1, close: vi.fn() } }
    window.__test.rebooting = true
    window.__test.scheduleRebootReconnect()
    vi.advanceTimersByTime(7999)
    expect(created).toBe(0)
    vi.advanceTimersByTime(1)
    expect(created).toBe(1)
    expect(window.__test.rebooting).toBe(false)
  })
})
```

- [ ] **Step 2: Run it and verify it fails**

Run: `npx vitest run tests/unit/app.test.js -t "reconnects once after a reboot"`
Expected: FAIL, `scheduleRebootReconnect` is not a function.

- [ ] **Step 3: Implement**

Add near `connectWS`:

```js
function scheduleRebootReconnect() {
  setTimeout(function () {
    rebooting = false;
    wsRetries = 0;
    connectWS();
  }, 8000);
}
```

Call it from the reboot confirm handler only when the POST succeeds. The current `.then` runs on both outcomes, so use `postJSON`'s boolean and clear `rebooting` on failure:

```js
postJSON('/api/system/reboot', {}).then(function (ok) {
  if (!ok) { rebooting = false; return; }
  statusBar.textContent = 'Rebooting...';
  scheduleRebootReconnect();
});
```

Add a `defineProperty` entry next to `onBeforeUnload` in the `__test` block:

```js
Object.defineProperty(window.__test, 'scheduleRebootReconnect', { value: scheduleRebootReconnect, enumerable: true, configurable: true });
```

- [ ] **Step 4: Run the test and the full unit suite**

Run: `npx vitest run tests/unit/app.test.js -t "reconnects once after a reboot"` → PASS
Run: `npm run test:unit` → PASS

- [ ] **Step 5: Commit**

```bash
git add app.js tests/unit/app.test.js
git commit -m "fix: reconnect the page after a reboot"
```

### Task 5: Rebuild, measure, and record the budget

**Files:**
- Modify: `app.min.js`, `src/prsl_assets.c`, `src/prsl_assets.h`, `CHANGELOG.md`

**Interfaces:**
- Consumes: all four fixes (or three, if Step 3 drops Task 4).
- Produces: rebuilt assets and the 0.10.0 JS budget line.

- [ ] **Step 1: Record the pre-fix baseline**

Before building, measure the committed artifact:

```bash
wc -c app.min.js
gzip -9 -c app.min.js | wc -c
```

Expected: about 23,303 raw / 8,009 gzip. The CHANGELOG's 23,289 / 7,992 line was measured on a different commit and gzip build; use today's numbers as the baseline, and use the same two commands for the after measurement.

- [ ] **Step 2: Build**

Run: `npm run build`
Expected: `app.min.js` and both asset files change.

- [ ] **Step 3: Measure the delta**

Run the two commands from Step 1 again. The gzip delta is the new gzip size minus the Step 1 baseline; the limit is **≤ +250 gzip** (raw is informational).

If the delta is over 250, drop fix 4: `git revert --no-edit <task-4-commit>`, rebuild, and re-measure. Record that decision because Tasks 6 and 8 must then describe **three** fixes and say a reboot needs a manual page reload.

- [ ] **Step 4: Run the full suite**

Run: `npm test`
If `.venv` or Chromium is missing, run the E2E setup in `AGENTS.md` first.
Expected: native, vitest, and Playwright all pass.

- [ ] **Step 5: Update the budget line**

Replace the `JS budget:` line in the 0.10.0 CHANGELOG section with the pre-fix and post-fix raw/gzip numbers and a one-line note naming the fixes included (four, or three plus "a reboot needs a page reload" if fix 4 was dropped).

- [ ] **Step 6: Commit and open the PR**

```bash
git add app.min.js src/prsl_assets.c src/prsl_assets.h CHANGELOG.md
git commit -m "build: ship the client fixes and record the JS budget"
git push -u origin feature/0.10-client-fixes
```

Open a PR titled `fix: client reconnect, Save gate, and readout fixes`. Merge it before Task 6.

---

## Phase B — Minimal 0.10.0

Branch: `release/0.10.0` off `main` after Phase A merges.

### Task 6: Refresh the backlog for 0.10 and 0.11

**Files:**
- Modify: `docs/BACKLOG.md`

**Interfaces:**
- Consumes: Phase A merged; the 0.11 demo design.
- Produces: a backlog that matches reality.

- [ ] **Step 1: Update the release state**

- Set `Last updated` to today.
- In the 0.9.0 sequence line, remove "not pushed yet" (the tag and `main` are pushed).
- Add a checked 0.10 code item for the client fixes (four, or three if Task 5 dropped the reboot reconnect), pointing at the design's "Client fixes" section.
- Note that the demo, preview, and showcase are 0.11 work and link `docs/superpowers/specs/2026-11-29-demo-example-design.md`.

- [ ] **Step 2: Adjust the 0.10 gates**

- Keep **Real-hardware verification** and mark that the session uses `examples/ota`, `examples/upload`, `examples/basic`, plus the stop sketch from Task 9.
- Keep **Release checklist/docs** but scope it to the README migration note and install URL.
- Move **Stability promise**, **Distribution**, and **Presentation pass** to a new "0.11.0 gates" section, with one line each.

- [ ] **Step 3: Check and commit**

Run: `git diff --check`
Expected: no whitespace errors.

```bash
git add docs/BACKLOG.md
git commit -m "docs: refresh the backlog for 0.10 and 0.11"
```

### Task 7: Correct the three documentation errors

**Files:**
- Modify: `examples/secure/README.md:116-119`
- Modify: `docs/superpowers/specs/2026-11-13-secure-example-design.md:255-266`
- Modify: `docs/reference/field-format.md:30`
- Modify: `docs/BACKLOG.md:45-50`

**Interfaces:**
- Consumes: the design's documentation corrections.
- Produces: docs that match the 3.12.x ESP32 stack.

- [ ] **Step 1: Fix the secure example's TLS advice**

Replace "switch the example to `beginSecure()` with a certificate" with: TLS on ESP32 requires a different server stack (ESP-IDF `esp_https_server` or PsychicHttp); this fork compiles `beginSecure()` out because AsyncTCP on ESP32 does not define `ASYNC_TCP_SSL_ENABLED`. Keep the trusted-LAN and reverse-proxy options.

- [ ] **Step 2: Add the spec correction**

At the spec's HTTPS caveat, append a dated note with the same finding. Do not rewrite the historical body.

- [ ] **Step 3: Fix the textarea row**

Change `docs/reference/field-format.md`'s `textarea` "Used In" cell from `settings only` to `settings, status`, noting status renders it disabled.

- [ ] **Step 4: Fix the restart wording**

In the backlog's checked `prsl_stop()` item, add that a restart needs `server->reset()` before re-registering, per `API_REFERENCE.md`.

- [ ] **Step 5: Check and commit**

Run: `git diff --check`; commit all four files with `docs: correct TLS, textarea, and restart notes`.

### Task 8: Add the migration note and changelog entry

**Files:**
- Modify: `README.md` (add an "Upgrading from 0.9" subsection after "Installing on ESP32")
- Modify: `CHANGELOG.md` (0.10.0 section)

**Interfaces:**
- Consumes: the 0.9 → 0.10 wire change and the client fixes.
- Produces: an upgrade note a user can follow.

- [ ] **Step 1: Write the README subsection**

Three bullets: protocol errors are now `type:"message"` (update custom clients), the client fixes, and `prsl_stop()` is a shutdown call (link `API_REFERENCE.md`). Do not duplicate the full changelog.

- [ ] **Step 2: Add the changelog client bullet**

In `CHANGELOG.md` under 0.10.0, add one bullet: reconnect error cleared, range readout synced, and Save gated while the change prompt is open. Add "reboot reconnects after 8 s" only if Task 5 kept fix 4; if it was dropped, write "a reboot needs a manual page reload" instead. Keep the JS budget line from Task 5.

- [ ] **Step 3: Check and commit**

Run: `git diff --check`; commit with `docs: add the 0.9 to 0.10 upgrade note`.

### Task 9: Write the 0.10 hardware checklist and stop sketch

**Files:**
- Create: `docs/release/0.10-hardware.md`
- Create: `tests/hardware/stop_mid_upload/platformio.ini`
- Create: `tests/hardware/stop_mid_upload/.gitignore`
- Create: `tests/hardware/stop_mid_upload/src/main.cpp`

**Interfaces:**
- Consumes: `prsl_stop()`, `prsl_message()`, `prsl_add_file_field()`, a file upload field, serial.
- Produces: a manual checklist and a flashable sketch for the `stop` gate.

- [ ] **Step 1: Write the checklist**

Cover: OTA with `examples/ota` (upload a `.bin`, reboot, version changes); `examples/upload` (upload, Save, Reset, disconnect mid-upload → ABORT, idle timeout → ABORT); `examples/basic` (Save, Reset, reboot); the stop sketch (start an upload, type `stop`, one ABORT, device reboots); `prsl_message` via the stop sketch's `msg <text>` command; `prsl_disconnect_clients` via the secure example login/logout. Record expected serial/UI output for each.

- [ ] **Step 2: Write the stop sketch**

`platformio.ini` copies the pin from `tests/pio_smoke/platformio.ini`:

```ini
[env:esp32]
platform = espressif32@7.1.2
framework = arduino
board = esp32dev
lib_deps =
    esp32async/ESPAsyncWebServer@^3.12.0
    symlink://../../..
```

`.gitignore` contains `.pio/` so Step 3's build tree is never staged.

`src/main.cpp`:
- `Serial.begin(115200);`, `WiFi.mode(WIFI_AP);`, `WiFi.softAP("parasol-stop");`, `AsyncWebServer server(80);`
- `prsl_add_group("fw", "Firmware");`
- `prsl_add_file_field("fw", "bin", "Image", &opts);` with `opts.on_upload` printing `u->event` (META/CHUNK/END/ABORT), `opts.accept = ".bin"`, and `opts.max_size = 4 * 1024 * 1024`.
- `prsl_init(&server, NULL, NULL, NULL); prsl_start();`
- `loop()` accumulates `Serial` bytes until `\n`. On `msg <text>`, call `prsl_message(PRSL_MSG_INFO, text)`. On `stop`, call `prsl_stop()`, record `millis()`, and call `esp_restart()` from `loop()` once 2000 ms have elapsed. Never call either from a library callback.

- [ ] **Step 3: Build it**

Run: `pio run -d tests/hardware/stop_mid_upload`
Expected: SUCCESS. If `pio` is missing, create `.venv-pio`, install PlatformIO, and run from it.

- [ ] **Step 4: Commit**

```bash
git add docs/release/0.10-hardware.md tests/hardware/stop_mid_upload
git commit -m "test: add the 0.10 hardware checklist and stop sketch"
```

### Task 10: Hardware gate, tag, and install URLs

**Human checkpoint. Do not tag until every checklist item passes.**

- [ ] **Step 1: Run the hardware checklist**

Use a real ESP32. Record results in `docs/release/0.10-hardware.md`. If anything fails, fix it on this branch and repeat.

- [ ] **Step 2: Merge and tag**

Confirm `library.json` says `"version": "0.10.0"` and `CHANGELOG.md` has a 0.10.0 section, then:

```bash
git checkout main
git merge --no-ff release/0.10.0
git push origin main
git tag v0.10.0
git push origin v0.10.0
```

- [ ] **Step 3: Wait for the release job**

Confirm the `release` job in CI created `parasol-v0.10.0.tar.gz` on the GitHub release.

- [ ] **Step 4: Update the install URLs**

In `README.md`, change both `v0.9.0` references to `v0.10.0`. Run `git diff --check`, commit with `docs: point installs at v0.10.0`, and push `main`.

---

## Phase C — Test-server preview

Branch: `feature/0.11-preview` off `main` after 0.10.0.

### Task 11: Add the shared demo schema

**Files:**
- Create: `test_server/demo_schema.json`
- Create: `test_server/demo_profile.py`
- Create: `test_server/test_demo.py`

**Interfaces:**
- Consumes: the spec's field table and Wi-Fi simulation rules.
- Produces: `demo_profile.SETTINGS` and `demo_profile.STATUS` (wire-shaped dicts), plus `demo_profile.seed(nvs, applied, status)`.

- [ ] **Step 1: Write the schema test first**

Create `test_server/test_demo.py` with the schema contract. Count groups over `SETTINGS` (5) and `STATUS` (1); count field types only within `SETTINGS`, because the status group adds a third `number` (RSSI):

```python
from test_server import demo_profile

SETTINGS = demo_profile.SETTINGS
STATUS = demo_profile.STATUS

TYPES = {"text", "password", "checkbox", "select", "number", "range",
         "color", "radio", "switch", "file", "textarea", "email", "tel", "url"}


def field_keys():
    return [(g, k) for g, fields in SETTINGS.items() for k in fields if k != "label"]


def test_groups_and_counts():
    assert set(SETTINGS) == {"wifi", "led", "file", "owner", "advanced"}
    assert set(STATUS) == {"device"}
    keys = field_keys()
    assert len(keys) == 16
    types = [SETTINGS[g][k][0] for g, k in keys]
    assert set(types) == TYPES
    assert types.count("select") == 2
    assert types.count("number") == 2
    assert {k for k in STATUS["device"] if k != "label"} == {
        "chip", "mac", "uptime", "heap", "ap_ip", "home_ip", "wifi", "rssi"}


def test_contract_values():
    assert "required" not in SETTINGS["wifi"]["password"][2].get("attrs", {})
    notes = SETTINGS["file"]["notes"][2]
    assert ".txt" in notes["accept"]
    assert notes["max_size"] == 2048
    assert [o[0] for o in SETTINGS["led"]["output"][2]["options"]] == ["mono", "rgb"]
```

- [ ] **Step 2: Run it and verify it fails**

Run: `. .venv/bin/activate && pytest test_server/test_demo.py -q`
Expected: FAIL while importing `test_server.demo_profile` (it does not exist yet).

- [ ] **Step 3: Write the JSON and loader**

Use the design's table ("Sections and fields") for group ids, keys, types, defaults, and labels. The JSON is wire-shaped, using the test server's own format:

```json
{"settings": {"wifi": {"label": "Wi-Fi", "ssid": ["text", "SSID", {"value": "HomeNet"}]}},
 "status": {"device": {"label": "Device", "chip": ["text", "Chip", {"value": "ESP32"}]}}}
```

Seed `HomeNet`, the eight-character mask `********` for `wifi.password`, `notes.txt` as the file label, and a short sample note in `file.contents`. Fix these opts because the tests pin them: `file.notes` uses `"accept": ".txt"` and `"max_size": 2048`; `led.output` options are `[["mono", "Mono"], ["rgb", "RGB"]]`; `led.brightness` is a range `0–255` (default 128); both pins are numbers `0–33` (defaults 2 and 4); `wifi.auto_join` is an on checkbox; `led.mode` is a radio Solid/Blink; `advanced.log_level` is a select Error/Warn/Info/Debug. Help text and field order are free choices per the spec's open calls.

`demo_profile.py` imports `json` and `pathlib.Path`, opens the JSON relative to its file, and exposes:

```python
_raw = json.loads((Path(__file__).with_name("demo_schema.json")).read_text())
SETTINGS = _raw["settings"]
STATUS = _raw["status"]
```

- [ ] **Step 4: Run the test**

Run: `. .venv/bin/activate && pytest test_server/test_demo.py -q` → PASS

- [ ] **Step 5: Commit**

```bash
git add test_server/demo_schema.json test_server/demo_profile.py test_server/test_demo.py
git commit -m "test: add the shared demo schema"
```

### Task 12: Implement the demo runtime

**Files:**
- Modify: `test_server/demo_profile.py`
- Modify: `test_server/test_demo.py`

**Interfaces:**
- Consumes: the schema and seed.
- Produces:
  - `DemoCtx(nvs: dict, applied: dict, status: dict, message, broadcast, set_dirty)` — a plain class with those six attributes; `message(level, text)` and `broadcast()` are async, `set_dirty(bool)` is sync.
  - `DemoRuntime.seed(nvs: dict, applied: dict, status: dict) -> None`
  - `DemoRuntime.apply(key: str, value, ctx: DemoCtx) -> tuple[object, str | None]` — the value to store and an optional INFO message.
  - `async DemoRuntime.save(data: dict, ctx: DemoCtx) -> None`
  - `async DemoRuntime.upload_end(name: str, body: bytes, ctx: DemoCtx) -> None`
  - `async DemoRuntime.reset(ctx: DemoCtx) -> None`
  - `DemoRuntime.status() -> dict` — values for the status keys `wifi`, `home_ip`, `rssi`, `heap`; `uptime` stays with the existing `build_status()` formatter.
  - `async DemoRuntime.wait_idle() -> None` — await the scheduled join, if any (tests only).
  - Module constants `COUNTDOWN_STEP = 1.0` and `JOIN_DELAY = 1.5`; tests monkeypatch both to `0`.

The runtime keeps the real password in `self.password` (never returned to a client) and the last saved values in `self.saved`, `self.saved_password`, and the Wi-Fi state.

Behavior is fixed by the spec's "Wi-Fi simulation" section:
- `apply`:
  - `wifi.password`: empty or all `*` returns the current applied value unchanged; a non-empty value shorter than 8 returns the current value and `Password must be 8–63 characters`; otherwise stores the secret in `self.password` and returns `********`.
  - `led.mono_pin` / `led.rgb_pin`: when the other output is active and the submitted value differs from `ctx.applied[key]`, returns the stored value and "Switch LED output to Mono/RGB to change this pin" (naming the target output).
  - anything else: returns the value unchanged.
- `save`:
  - Flattens `data` (`group.key` -> `[2].get("value")`) and routes each value through `apply`; writes the results to `ctx.applied` and emits any message `apply` returned. File-field labels (`file.notes`) are skipped.
  - Empty `wifi.ssid` cancels any join, sets Wi-Fi to `Idle`, clears `home_ip`, and emits `Wi-Fi cleared`.
  - If the submitted SSID differs from the last saved SSID (`self.saved["wifi.ssid"]`) or the password differs from `self.saved_password`, and the SSID is non-empty, schedules the join and returns; it never awaits it. Compare with the saved snapshot, not with the value inside this save: the client may already have applied the new SSID before Save. (Auto-join is a boot rule and is not simulated.)
  - The join task emits five countdown messages one `COUNTDOWN_STEP` apart, waits `JOIN_DELAY`, then sets `Failed: not found` when the SSID contains `5g` (case-insensitive) or `Connected` with `home_ip` `192.168.1.42`, and emits the matching message. It updates both the runtime state and `ctx.status`.
  - Commits the textarea: `file.contents` becomes the saved note and `file.notes` becomes `notes.txt`; snapshots `ctx.applied`, the password, and the Wi-Fi state.
- `upload_end` decodes the body into `file.contents`, sets `file.notes` to `notes.txt (pending)`, calls `ctx.set_dirty(True)`, broadcasts, and emits a message.
- `reset` cancels a pending join, restores `ctx.applied` from the snapshot, restores `self.password` and the Wi-Fi state, and calls `ctx.set_dirty(False)`.
- `seed` writes the schema seeds into `applied` and `nvs`, sets the connected seed in `status`, sets `self.password` to a non-empty seed secret (the `********` label is not the secret), and records the initial snapshot.

- [ ] **Step 1: Write the failing runtime tests**

Extend the imports at the top of `test_server/test_demo.py` with `import asyncio` and `import pytest`, then add:

```python
def make_ctx():
    sent = []
    async def message(level, text):
        sent.append((level, text))
    async def broadcast():
        pass
    ctx = demo_profile.DemoCtx({}, {}, {}, message, broadcast, lambda v: None)
    return ctx, sent


@pytest.fixture(autouse=True)
def fast_join(monkeypatch):
    monkeypatch.setattr(demo_profile, "COUNTDOWN_STEP", 0)
    monkeypatch.setattr(demo_profile, "JOIN_DELAY", 0)


def seeded():
    demo = demo_profile.DemoRuntime()
    ctx, sent = make_ctx()
    demo.seed(ctx.nvs, ctx.applied, ctx.status)
    return demo, ctx, sent


def test_apply_masks_password():
    demo, ctx, _ = seeded()
    value, msg = demo.apply("wifi.password", "secret123", ctx)
    assert value == "********"
    assert msg is None
    value, msg = demo.apply("wifi.password", "********", ctx)
    assert value == "********"
    value, msg = demo.apply("wifi.password", "short", ctx)
    assert value == "********"
    assert "8" in msg


def test_apply_inactive_pin_discards():
    demo, ctx, _ = seeded()
    ctx.applied["led.output"] = "mono"
    ctx.applied["led.rgb_pin"] = 4
    value, msg = demo.apply("led.rgb_pin", 5, ctx)
    assert value == 4
    assert msg


def test_save_joins_and_5g_fails():
    async def run(ssid):
        demo, ctx, sent = seeded()
        await demo.save({"wifi": {"ssid": ["text", "SSID", {"value": ssid}]}}, ctx)
        await demo.wait_idle()
        return ctx, sent

    ctx, sent = asyncio.run(run("Home5G"))
    assert ctx.status["device.wifi"] == "Failed: not found"
    assert any("not found" in text for _, text in sent)

    ctx, _ = asyncio.run(run("Home2G"))
    assert ctx.status["device.wifi"] == "Connected"
    assert ctx.status["device.home_ip"] == "192.168.1.42"

    ctx, _ = asyncio.run(run(""))
    assert ctx.status["device.wifi"] == "Idle"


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
```

- [ ] **Step 2: Run and verify they fail**

Run: `. .venv/bin/activate && pytest test_server/test_demo.py -q`
Expected: FAIL on the missing `DemoRuntime`/`DemoCtx`.

- [ ] **Step 3: Implement the runtime**

One `DemoRuntime` class and one plain `DemoCtx` class, no framework. Keep the countdown and fake join in one async method (`_join`) scheduled with `asyncio.create_task`; `wait_idle` awaits that task and clears it; `reset` cancels it. `_join` reads the module-level `COUNTDOWN_STEP` and `JOIN_DELAY` at call time (do not copy them onto `self` in `__init__`), so the test fixture can zero them.

- [ ] **Step 4: Run the tests**

Run: `. .venv/bin/activate && pytest test_server/test_demo.py -q` → PASS

- [ ] **Step 5: Commit**

```bash
git add test_server/demo_profile.py test_server/test_demo.py
git commit -m "test: implement the demo runtime"
```

### Task 13: Wire demo mode into the test server

**Files:**
- Modify: `test_server/main.py` (profile selection, save, apply, upload, reset, status, message)
- Modify: `test_server/demo_profile.py` (only if a hook needs a small accessor)
- Modify: `test_server/test_demo.py`

**Interfaces:**
- Consumes: `DemoRuntime`, `DemoCtx`.
- Produces: `PARASOL_DEMO=1 uvicorn test_server.main:app` serves the demo; without it the current behavior is byte-for-byte unchanged. `broadcast_message(level, text)` is the single broadcaster used by `/api/test/message` and the runtime.

- [ ] **Step 1: Add the profile switch**

In `main.py`, after the default `SETTINGS`/`STATUS` definitions, add:

```python
demo = None
if os.getenv("PARASOL_DEMO") == "1":
    from . import demo_profile
    SETTINGS = demo_profile.SETTINGS
    STATUS = demo_profile.STATUS
    demo = demo_profile.DemoRuntime()
```

Add `import os` with the other imports.

In `startup()`, after the two seeding loops, add:

```python
if demo:
    demo.seed(nvs_store, applied_store, status_store)
```

In `build_status()`, before its `for group_id ...` loop, add:

```python
if demo:
    for k, v in demo.status().items():
        status_store["device." + k] = v
```

Near `broadcast_settings`, add the shared broadcaster and the ctx factory:

```python
def _set_dirty(v):
    global _dirty
    _dirty = v

async def broadcast_message(level, text):
    payload = {"type": "message", "level": level, "message": text}
    for client in list(connected):
        try:
            await client.send_json(payload)
        except Exception:
            connected.discard(client)

def demo_ctx():
    async def message(level, text):
        await broadcast_message(level, text)
    async def broadcast():
        await broadcast_settings()
    return demo_profile.DemoCtx(nvs_store, applied_store, status_store,
                                message, broadcast, _set_dirty)
```

Change `/api/test/message` to call `await broadcast_message(body.get("level", "info"), body.get("message", ""))` instead of its own loop.

- [ ] **Step 2: Add the handler branches**

- **Save** (`api_settings_save`): after the upload-lock check and the `data` dict validation, before the default per-group write loop, add `if demo: await demo.save(data, demo_ctx()); _dirty = False; await broadcast_settings(); return {}`. The demo branch skips the `_pending` promotion.
- **Apply** (WS `action:"apply"`): build `ctx = demo_ctx()` once per message. In the per-field loop, when `demo` is set and `schema_entry` exists, keep the existing `schema_entry[0] != "file"` guard, then replace the default store write with `value, msg = demo.apply(store_key, value, ctx); applied_store[store_key] = value; applied += 1`, and collect `msg` when it is set. Keep the existing `ack_d` read-back pass unchanged: it reads `applied_store`, so it already reports the masked and discarded values. After sending the ack, if demo, `await broadcast_message("info", msg)` for each collected message, then broadcast if `applied`.
- **Upload** (`api_upload_put`): after the try/finally (which clears `_uploading`) and before the `if store_key == "config.file"` branch, add `if demo and store_key == "file.notes": await demo.upload_end(name, body, demo_ctx()); return PlainTextResponse("OK")`. The default temp/commit path is skipped.
- **Reset** (`api_settings_reset`): immediately after the upload-lock check, before `nvs_store.clear()`, add `if demo: await demo.reset(demo_ctx()); _dirty = False; await broadcast_settings(); return {}`.
- **Status**: Step 1's `build_status` hook supplies Wi-Fi, Home IP, RSSI, and heap; the existing uptime formatter still runs.

- [ ] **Step 3: Add the demo-mode smoke tests**

Add to `test_server/test_demo.py` (runs each mode in a fresh interpreter so the import-time switch is real):

```python
import os
import subprocess
import sys
from pathlib import Path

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
```

- [ ] **Step 4: Run the default regression suite**

Run: `. .venv/bin/activate && pytest test_server -q`
Run: `npm run test:e2e`
Expected: both pass; the demo switch is off.

- [ ] **Step 5: Run demo mode manually**

Run: `PARASOL_DEMO=1 uvicorn test_server.main:app --host 0.0.0.0 --port 8000`
Open `http://<container-host>:8000` (or `http://127.0.0.1:8000` from inside the container), confirm the six sections and the seeded connected state. `--host 0.0.0.0` is required for the container port mapping. Port 8000 is also Playwright's e2e port: stop this preview before `npm run test:e2e`, or `reuseExistingServer` will run the suite against the demo schema.

- [ ] **Step 6: Commit**

```bash
git add test_server/main.py test_server/demo_profile.py test_server/test_demo.py
git commit -m "feat: serve the demo profile behind PARASOL_DEMO"
```

### Task 14: Look-and-feel review and schema freeze

**Files:**
- Modify: `test_server/demo_schema.json` (labels, help, seeds only)
- Modify: `test_server/demo_profile.py` (copy only)

**Interfaces:**
- Consumes: the running preview.
- Produces: the frozen contract for the firmware plan.

- [ ] **Step 1: Run the preview**

Run: `PARASOL_DEMO=1 uvicorn test_server.main:app --host 0.0.0.0 --port 8000`

- [ ] **Step 2: Review at both widths**

At desktop and a narrow viewport, open every section and check: all 14 types appear (in settings, `select` and `number` appear twice; status adds an RSSI number); the LED Mono/RGB/number layout reads clearly; the file upload opens the prompt and leaves Save disabled until Load/Keep; the Wi-Fi countdown and `Home5G` failure are visible; the message bar is legible; no section feels empty or crowded.

- [ ] **Step 3: Fix only labels, help, order, and seeds**

Do not change field types or keys here; they are the firmware contract. Re-run `. .venv/bin/activate && pytest test_server/test_demo.py -q` after any change.

- [ ] **Step 4: Freeze and commit**

```bash
git add test_server/demo_schema.json test_server/demo_profile.py
git commit -m "feat: finalize the demo preview schema"
```

- [ ] **Step 5: Stop for approval**

Do not start the firmware or showcase plans until the look and feel is approved. Append `; preview approved <YYYY-MM-DD>` to the spec's `Status:` line in `docs/superpowers/specs/2026-11-29-demo-example-design.md`; it already reads `approved (2026-11-30)` for the design itself.

---

## Out of scope for this plan

- `examples/demo` firmware, the mono/RGB drivers, serial console, and the hardware session for 0.11.
- The static GitHub Pages showcase and `showcase/mock.js`.
- `scripts/check_demo_schema.py` (it needs the firmware to compare against).
- 0.11 docs, presentation, stability promise, and PlatformIO publishing.
