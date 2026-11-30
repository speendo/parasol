# Client Fixes, 0.10 Prep, and Test-Server Preview — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the four `app.js` fixes, cut a minimal, hardware-smoked 0.10.0, and build the test-server preview so the demo's look and feel can be approved before firmware work.

**Architecture:** Three sequential slices on separate branches off `main`: client fixes in `app.js`, then the 0.10.0 release/docs, then a demo profile in the FastAPI test server fed by one shared JSON schema. The default test-server schema and the wire protocol do not change.

**Tech Stack:** vanilla client JS, vitest, Playwright, FastAPI + pytest, Arduino-ESP32 2.0.x for the manual `prsl_stop()` sketch.

**Spec:** `docs/superpowers/specs/2026-11-29-demo-example-design.md`

## Global Constraints

- Node: `. ~/.nvm/nvm.sh && export PATH="/config/.nvm/versions/node/v24.17.0/bin:$PATH"`.
- Branch order: `feature/0.10-client-fixes` → merge → `release/0.10.0` → merge/tag → `feature/0.11-preview`.
- No wire-format, C API, or default test-server schema changes in this plan.
- After any `app.js` change, rebuild and commit `app.min.js` and `src/prsl_assets.c/h`; CI fails on stale assets.
- JS budget: stay at or below 23,289 raw / 7,992 gzip **+250 gzip**. If over, revert the reboot reconnect fix (Task 4) and re-measure before committing anything else.
- The 0.10.0 tag waits for the manual hardware checklist in Task 10.
- Demo mode is opt-in with `PARASOL_DEMO=1`; the existing pytest and Playwright suites are the regression check for the default schema.
- The shared demo schema is `test_server/demo_schema.json`; the firmware and the drift guard are out of scope for this plan.

## Preflight

Merge the design + plan branch (`feature/0.11-demo-example`) to `main` first; this document and the spec live there. Every task below branches from `main` after that merge.

## Review Focus

- **Save after the change prompt:** Save must be disabled while `#server-changed` is visible and enabled again after Load, Keep, or a hidden bar. A stuck disabled Save is the failure.
- **Reconnect status:** clearing the bar on `ws.onopen` must not leave the retry ladder armed, and must not erase a message that arrives after the open.
- **Range readout:** the number beside a range must match after initial load, Reset, and status/undo updates, not only after a user drag.
- **Reboot reconnect:** the 8 s reconnect must fire once and clear `rebooting`; it must not leave the page dead or open two sockets.
- **Demo isolation:** `PARASOL_DEMO` must not alter the default e2e schema, and masked passwords or inactive-pin edits must never reach the stored value.

---

## Phase A — Client fixes

Branch: `feature/0.10-client-fixes` off `main`. One PR. One commit per fix, plus the build commit.

### Task 1: Clear the reconnect error

**Files:**
- Modify: `app.js:255-266` (`connectWS`)
- Test: `tests/unit/app.test.js`

**Interfaces:**
- Consumes: existing `clearStatus()`, `onWSClose`, `connectWS`, `window.__test`.
- Produces: `ws.onopen` resets `wsRetries` and clears the status bar.

- [ ] **Step 1: Write the failing test**

Add a `describe('reconnect status')` near the existing `beforeunload` WebSocket tests:

```js
describe('reconnect status', function () {
  var sock
  var realWS = window.WebSocket

  beforeEach(function () {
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
    expect(document.getElementById('status-bar').textContent).toContain('Connection lost')
    sock.onopen()
    expect(document.getElementById('status-bar').textContent).toBe('')
    window.__test.receiveWSMessage({ data: JSON.stringify({ type: 'message', level: 'info', message: 'Saved' }) })
    expect(document.getElementById('status-bar').textContent).toContain('Saved')
  })
})
```

- [ ] **Step 2: Run it and verify it fails**

Run: `npx vitest run tests/unit/app.test.js -t "clears the connection error"`
Expected: FAIL, the status bar still contains `Connection lost`.

- [ ] **Step 3: Implement**

Replace the empty handler:

```js
ws.onopen = function () { wsRetries = 0; clearStatus(); };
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
- Modify: `app.js:160-169` (`updateUI`), `app.js:892-896` (`hideNotification`)
- Test: `tests/unit/app.test.js`

**Interfaces:**
- Consumes: `showExternalNotification`, `hideNotification`, `updateUI`, `window.__test.dirty`, `window.__test.formInteracted`.
- Produces: `#btn-save-apply` is disabled while `#server-changed` is visible; `hideNotification()` calls `updateUI()`.

- [ ] **Step 1: Write the failing test**

```js
it('disables Save while the change prompt is visible and re-enables it after', function () {
  window.__test.dirty = true
  window.__test.formInteracted = true
  window.updateUI()
  var save = document.getElementById('btn-save-apply')
  expect(save.hidden).toBe(false)
  window.showExternalNotification([{ label: 'Contents' }])
  window.updateUI()
  expect(save.disabled).toBe(true)
  window.hideNotification()
  expect(save.disabled).toBe(false)
})
```

- [ ] **Step 2: Run it and verify it fails**

Run: `npx vitest run tests/unit/app.test.js -t "disables Save while"`
Expected: FAIL, Save is enabled while the bar is visible.

- [ ] **Step 3: Implement**

In `updateUI`:

```js
var bar = document.getElementById('server-changed');
var pendingChoice = bar && !bar.hidden;
btnSaveApply.disabled = !showBtn || pendingChoice;
```

In `hideNotification`, after hiding the bar and removing the class, call `updateUI()`.

- [ ] **Step 4: Run the test and the full unit suite**

Run: `npx vitest run tests/unit/app.test.js -t "disables Save while"` → PASS
Run: `npm run test:unit` → PASS

- [ ] **Step 5: Commit**

```bash
git add app.js tests/unit/app.test.js
git commit -m "fix: block Save while the server-change prompt is open"
```

### Task 4: Reconnect after a reboot

**Files:**
- Modify: `app.js:1198-1206` (reboot confirm handler), `app.js:1645-1684` (`__test` exports)
- Test: `tests/unit/app.test.js`

**Interfaces:**
- Consumes: `rebooting`, `wsRetries`, `connectWS`.
- Produces: `scheduleRebootReconnect()` waits 8 s, clears `rebooting`, resets retries, calls `connectWS()`; exported as `window.__test.scheduleRebootReconnect`.

- [ ] **Step 1: Write the failing test**

```js
it('reconnects once after a reboot delay', function () {
  vi.useFakeTimers()
  var created = 0
  var realWS = window.WebSocket
  window.WebSocket = function () { created++; return { readyState: 1, close: vi.fn() } }
  window.__test.rebooting = true
  window.__test.scheduleRebootReconnect()
  vi.advanceTimersByTime(7999)
  expect(created).toBe(0)
  vi.advanceTimersByTime(1)
  expect(created).toBe(1)
  expect(window.__test.rebooting).toBe(false)
  window.disconnectWS()
  window.WebSocket = realWS
  vi.useRealTimers()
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

Call it from the reboot confirm success handler after setting `statusBar.textContent = 'Rebooting...'`. Add `scheduleRebootReconnect: scheduleRebootReconnect` to the `__test` export object.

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
- Consumes: all four fixes.
- Produces: rebuilt assets and the 0.10.0 JS budget line.

- [ ] **Step 1: Build**

Run: `npm run build`
Expected: `app.min.js` and both asset files change.

- [ ] **Step 2: Measure**

Run:

```bash
wc -c app.min.js
gzip -9 -c app.min.js | wc -c
```

Baseline is 23,289 raw / 7,992 gzip. If gzip is above 8,242, revert the Task 4 commit, rebuild, and re-measure before continuing.

- [ ] **Step 3: Run the full suite**

Run: `npm test`
Expected: native, vitest, and Playwright all pass.

- [ ] **Step 4: Update the budget line**

Replace the `JS budget:` line in the 0.10.0 CHANGELOG section with the measured raw/gzip numbers and a one-line note that the four client fixes are included.

- [ ] **Step 5: Commit and open the PR**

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
- Add a checked 0.10 code item for the four client fixes, pointing at the design's "Client fixes" section.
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

In `CHANGELOG.md` under 0.10.0, add one bullet: reconnect error cleared, range readout synced, Save gated while the change prompt is open, reboot reconnects after 8 s. Keep the existing JS budget line from Task 5.

- [ ] **Step 3: Check and commit**

Run: `git diff --check`; commit with `docs: add the 0.9 to 0.10 upgrade note`.

### Task 9: Write the 0.10 hardware checklist and stop sketch

**Files:**
- Create: `docs/release/0.10-hardware.md`
- Create: `tests/hardware/stop_mid_upload/platformio.ini`
- Create: `tests/hardware/stop_mid_upload/src/main.cpp`

**Interfaces:**
- Consumes: `prsl_stop()`, a file upload field, serial.
- Produces: a manual checklist and a flashable sketch for the `stop` gate.

- [ ] **Step 1: Write the checklist**

Cover: OTA with `examples/ota` (upload a `.bin`, reboot, version changes); `examples/upload` (upload, Save, Reset, disconnect mid-upload → ABORT, idle timeout → ABORT); `examples/basic` (Save, Reset, reboot); the stop sketch (start an upload, type `stop`, one ABORT, device reboots); `prsl_message` via the stop sketch or secure example; `prsl_disconnect_clients` via the secure example login/logout. Record expected serial/UI output for each.

- [ ] **Step 2: Write the stop sketch**

`platformio.ini`: `esp32dev`, Arduino framework, `esp32async/ESPAsyncWebServer@^3.12.0`, `lib_deps = symlink://../../..`. `main.cpp`: AP `parasol-stop`, a file field `fw` accepting `.bin`, `on_upload` logs META/CHUNK/END/ABORT; `loop()` reads one serial line and handles `msg <text>` with `prsl_message(PRSL_MSG_INFO, text)` and `stop` with `prsl_stop()` followed by a 2 s delayed `esp_restart()`.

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
- Produces: `demo_profile.SETTINGS`, `demo_profile.STATUS` (wire-shaped dicts), and `demo_profile.seed(nvs, applied, status)`.

- [ ] **Step 1: Write the schema test first**

The contract keys are:
- `wifi`: `ssid`, `password`, `auto_join`
- `led`: `output`, `mono_pin`, `rgb_pin`, `brightness`, `color`, `mode`, `enabled`
- `file`: `notes`, `contents`
- `owner`: `email`, `phone`
- `advanced`: `log_level`, `manifest_url`
- `device` (status): `chip`, `mac`, `uptime`, `heap`, `ap_ip`, `home_ip`, `wifi`, `rssi`

In `test_server/test_demo.py`, assert: six groups; 16 settings fields; all 14 types present; `select` and `number` twice; `wifi.password` is not `required`; `file.notes` accepts `.txt` with `max_size: 2048`; the LED output options are Mono/RGB; the device status has 8 fields including `ap_ip`, `home_ip`, and `wifi`.

- [ ] **Step 2: Run it and verify it fails**

Run: `. .venv/bin/activate && pytest test_server/test_demo.py -q`
Expected: FAIL, `demo_schema.json` does not exist.

- [ ] **Step 3: Write the JSON and loader**

Use the design's table for group ids, keys, types, defaults, and labels. The JSON shape is the test server's own: `{"settings": {group: {"label": "...", key: [type, label, opts]}}, "status": {...}}`. Seed `HomeNet`, a masked password, `notes.txt`, and the sample note. `demo_profile.py` opens the JSON relative to its file and exposes `SETTINGS`, `STATUS`, and `seed()`.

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
  - `DemoRuntime.apply(store_key: str, value) -> tuple[bool, object, str | None]` — `(handled, value_to_store, message)`.
  - `async DemoRuntime.save(data: dict, ctx: DemoCtx) -> None`.
  - `async DemoRuntime.upload_end(name: str, body: bytes, ctx: DemoCtx) -> None`.
  - `async DemoRuntime.reset(ctx: DemoCtx) -> None`.
  - `DemoRuntime.status() -> dict`.
  - `DemoCtx` fields: `nvs: dict`, `applied: dict`, `status: dict`, `message: Callable[[str, str], Awaitable[None]]`, `broadcast: Callable[[], Awaitable[None]]`, `set_dirty: Callable[[bool], None]`.
  - Wi-Fi state in `{"idle","joining","connected","failed"}`.

Behavior is fixed by the spec's "Wi-Fi simulation" section:
- Save triggers a join only when SSID/password changed or auto-join is on.
- Empty SSID clears to Idle.
- Five countdown messages, then a 1.5 s join; an SSID containing `5g` fails with `not found`; otherwise Connected at `192.168.1.42`.
- Password under 8 chars is rejected; a masked or empty password is unchanged.
- The inactive LED pin discards changes with a message.
- Upload `file.notes` sets `file.contents`, `notes.txt (pending)`, dirty, and a message; Save commits to the in-memory saved note and label; Reset restores the saved note.
- Status carries uptime, heap, Wi-Fi state, and Home IP.

- [ ] **Step 1: Write the failing runtime tests**

Add tests for: apply password masks the store; apply inactive pin keeps the old value and queues a message; save `Home5G` ends `failed/not found`; save `HomeNet` ends `connected` with the fake IP; empty SSID ends `idle`; upload fills `file.contents`; save commits the note; reset restores the saved note. Use a small `ctx` object with async no-op `message`/`broadcast` and call `asyncio.run` where needed. Use a zero countdown via a module constant to keep tests fast.

- [ ] **Step 2: Run and verify they fail**

Run: `. .venv/bin/activate && pytest test_server/test_demo.py -q`
Expected: FAIL on the missing runtime.

- [ ] **Step 3: Implement the runtime**

One `DemoRuntime` class, no framework. Keep the countdown and fake join in one async method; the test constant is the only time knob.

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
- Modify: `test_server/demo_profile.py`

**Interfaces:**
- Consumes: `DemoRuntime`.
- Produces: `PARASOL_DEMO=1 uvicorn test_server.main:app` serves the demo; without it the current behavior is byte-for-byte unchanged.

- [ ] **Step 1: Add the profile switch**

At import time, if `os.getenv("PARASOL_DEMO") == "1"`, import `demo_profile`, assign `SETTINGS`/`STATUS`, create `demo = DemoRuntime(...)`, and call `demo.seed(...)` at startup. Keep the default globals untouched otherwise.

- [ ] **Step 2: Add the handler branches**

- Save: if demo, update the store from the body, special-case password masking, the file textarea (in-memory commit), and the Wi-Fi join; broadcast; clear dirty; return `{}`.
- Apply: if demo, call `runtime.apply` for each key; use its store value in `ack_d`; broadcast only when something applied; send queued messages.
- Upload: if demo and `file.notes`, read the body as text, set the store/label, dirty, broadcast, message; skip the default temp path.
- Reset: if demo, restore the saved snapshot and note; broadcast.
- Status: if demo, fill Wi-Fi/Home IP/heap/uptime from the runtime.
- Messages: reuse one async `broadcast_message(level, text)` helper for the test endpoint and the runtime.

- [ ] **Step 3: Run the default regression suite**

Run: `. .venv/bin/activate && pytest test_server -q`
Run: `npm run test:e2e`
Expected: both pass; the demo switch is off.

- [ ] **Step 4: Run demo mode manually**

Run: `PARASOL_DEMO=1 .venv/bin/uvicorn test_server.main:app --port 8000`
Open `http://127.0.0.1:8000`, confirm the six sections and the seeded connected state.

- [ ] **Step 5: Commit**

```bash
git add test_server/main.py test_server/demo_profile.py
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

Run: `PARASOL_DEMO=1 .venv/bin/uvicorn test_server.main:app --port 8000`

- [ ] **Step 2: Review at both widths**

At desktop and a narrow viewport, open every section and check: all 14 types render once except `select`/`number` twice; the LED Mono/RGB/number layout reads clearly; the file upload opens the prompt and leaves Save disabled until Load/Keep; the Wi-Fi countdown and `Home5G` failure are visible; the message bar is legible; no section feels empty or crowded.

- [ ] **Step 3: Fix only labels, help, order, and seeds**

Do not change field types or keys here; they are the firmware contract. Re-run `pytest test_server/test_demo.py -q` after any change.

- [ ] **Step 4: Freeze and commit**

```bash
git add test_server/demo_schema.json test_server/demo_profile.py
git commit -m "feat: finalize the demo preview schema"
```

- [ ] **Step 5: Stop for approval**

Do not start the firmware or showcase plans until the look and feel is approved. Record the approval in the design doc's status line.

---

## Out of scope for this plan

- `examples/demo` firmware, the mono/RGB drivers, serial console, and the hardware session for 0.11.
- The static GitHub Pages showcase and `showcase/mock.js`.
- `scripts/check_demo_schema.py` (it needs the firmware to compare against).
- 0.11 docs, presentation, stability promise, and PlatformIO publishing.
