# Demo Message System and Preview Polish — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the demo preview honest and reviewable: fix the schema-level papercuts, add a deliberate Info/Warning/Error demo path, and replace the client's banner/message UI with a status row using Blades Pico variables and a live server-change dialog — including same-tab upload suppression.

**Architecture:** Two phases on top of the merged Blades CSS/colors work on `feature/0.11-preview`:
- **Phase A** is preview/schema/test-server only. No client bytes. Adds uptime help, drifting RSSI, a phone pattern, and a `Demo` message group that the firmware plan will mirror.
- **Phase B** is the shipped client. It replaces `#status-bar` + `#server-changed` with (1) a footer status row `[icon][message][×]` and (2) a native `<dialog>` showing a live `Field | Yours | Server` table, with all-or-nothing Apply server / Keep mine. Same-tab upload pushes auto-apply when the form is untouched; an edit forces the dialog.

**Tech Stack:** vanilla JS (ES5 style, `function`), Blades Pico fork v3.1.4 (vendored as `pico.jade.min.css`), FastAPI + pytest, vitest + jsdom, Playwright, ESP32 asset pipeline (`scripts/generate_assets.py`).

**Spec:** `docs/superpowers/specs/2026-12-17-message-row-and-change-dialog-design.md` (authoritative for the message row, dialog, upload suppression, and preview fixes), plus the dated addenda in `docs/superpowers/specs/2026-11-29-demo-example-design.md` and the other superseded specs. CSS/color prerequisite already merged: `docs/superpowers/specs/2026-12-17-blades-css-design.md` (dated addendum applied).

## Global Constraints

- The 0.10.0 release is frozen for this work: do not change `library.json`, the `0.10.0` CHANGELOG section, or the 0.10 tag. This is 0.11 preview/client work.
- No wire-format, C API, or default test-server schema changes. The demo schema (`PARASOL_DEMO=1`) is the only schema that changes, and the Demo group is the firmware contract for the 0.11 plan.
- After any `app.js` / `index.html` change: `npm run build`, commit `app.min.js` and `src/prsl_assets.c/h`; CI fails on stale assets.
- Phase B JS budget: current `app.min.js` is **8,092 gzip** (`gzip -9 -c app.min.js | wc -c`) after the Blades/color work; the cap is **8,259** → **+167 gzip** of headroom. Phase B must stay ≤ **8,259 gzip**, or stop for an explicit budget decision. If over, use the trim list in Task 8 before cutting features.
- Use Blades Pico components (`dialog`, `article`, `table`, `button`, `header/footer`) and semantic colour tokens; no new UI library, no inline-SVG icon set.
- Status colours are semantic (`--prsl-info-color`, `--prsl-warning-color`, `--prsl-danger-color`), not palette names. They are defined in `index.html` with `light-dark()` (warning/danger already exist; Task 4 adds info) and can be overridden through the `colors` map in `parasol_config.json`. Do not reintroduce `--pico-color-red`.
- Rebuild and run `npm test` (native + vitest + Playwright) after each client task. Playwright owns `127.0.0.1:8000`; stop any manual demo server before running it.
- The manual demo preview runs on `--host 0.0.0.0 --port 8000`.

## Agreed Decisions

1. **Modal on every server-change push.** Native `<dialog><article>`; no top banner. The table lists only pushed fields whose local and server values differ, with `Field | Yours | Server`. Passwords show the mask. Rows update on further pushes; the dialog closes itself when none remain. Esc and backdrop clicks do not dismiss it.
2. **All-or-nothing actions.**
   - **Apply server** writes the server value for the table's rows only. Every other local edit (e.g. a lower-down Brightness change) is preserved.
   - **Keep mine** sends the current form values for those rows only (WS apply), preserving the old "Keep" semantics.
   - There is no per-row choice.
3. **Save stays disabled while the dialog is open.** The modal already blocks pointer/keyboard access; `disabled` is defense in depth and preserves the existing Save-gate tests (Task 3 of the 2026-11-30 plan). Gate on `serverDialog.open`, not a visible bar.
4. **Same-tab upload suppression.** When a local upload starts, store `ownUpload = {key, snapshot, label}` where `key` is the file field's store key (e.g. `file.notes`), `snapshot = serialize()`, and `label` is the current file-field AV value. Upload broadcasts during `_meta.uploading` and the PUT `finally` block carry the **old** file label and must not consume the flag. On a settings push:
   - key absent from a partial push, or the pushed file-field value still equals `ownUpload.label` → ignore the push for suppression; leave `ownUpload` set;
   - uploaded push arrives (pushed file-field value differs from `label`) **and** `serialize() === snapshot` → call `updateAV(data)` first, then apply silently (`applyAV(); syncLS()`), skip the dialog, keep the server's dirty flag (Save remains), clear `ownUpload`;
   - uploaded push arrives but the form changed → clear `ownUpload`, keep the edit, take the normal dialog path;
   - abort/failure/timeout/any `finishUpload()` result other than `'Uploaded'` → clear `ownUpload`; success leaves it for the matching push;
   - other tabs never set the flag, so they get the dialog.
5. **Footer status row:** `[icon] [message] [×]`, fixed icon column (`aria-hidden`), fixed top-right close (never moves with text length), message wraps and takes the middle. Accent and left border use the level token (`--prsl-info-color` / `--prsl-warning-color` / `--prsl-danger-color`); message text stays neutral. `#status-live` carries plain words (`Info: …` / `Warning: …` / `Error: …`).
6. **Demo message path and server-change demo:** new `Demo` group with a `level` radio (`None/Info/Warning/Error`), `text`, and a `change` checkbox (`Simulate server change`). On Save: while `level` is not None, emit `prsl_message(level, text)`; leave the level selected (choose None to stop); if `change` is checked, change `owner.email` to a unique demo value **after** the saved snapshot, emit an info line, and push. Leave `change` checked so the user can trigger another change; unchecking stops it (resetting it server-side would create a spurious checkbox row in the dialog). The 5G join failure remains the natural warning path; the Demo group provides the deliberate error path and the only in-demo way to open the server-change dialog.
7. **Straight fixes:** uptime help “Refreshed every 3 seconds”; drifting RSSI while Connected (stays `0` when Idle/Failed); phone pattern `[0-9+()\-]{7,20}` with `inputmode=tel`, `maxlength=20`; leave the URL scheme requirement and help as-is.
8. **No preview-only toolbar.** The Demo group is the cross-platform path; the firmware plan implements it later. The HTML renderer needs no new code.

## Blades Pico Usage

- Decisions use Blades Pico's modal pattern: `<dialog><article><header>/<footer>`, a native `<table>` for the `Field | Yours | Server` columns, and native buttons in a `<div role="group">`. No custom table, column, or button primitives.
- Transient status has **no Blades Pico component** (it ships no toast/status widget). It is the only custom layout: a 3-column grid (`icon | text | close`) using Blades Pico spacing variables and the semantic `--prsl-*-color` tokens. The tokens use `light-dark()`, so no separate dark-mode block is needed. The dismiss button is the only restyled button (ghost, circular hit area).
- Form fields and the page shell remain Blades Pico. Do not add a component library or an icon font.

## Review Focus

- **Save gate:** a dialog open disables Save; closing enables it; no stuck state after Apply/Keep. Programmatic Save must not bypass it (`handleSaveApply()` guards `serverDialog.open`).
- **Live table:** a second push updates/removes rows and closes the dialog when empty; values render as text (no XSS); password masks never leak.
- **All-or-nothing scope:** Apply server leaves a lower-down local edit dirty and visible; Keep mine sends only the rows.
- **Same-tab upload:** untouched textarea → no dialog, contents + label applied, Save visible; edited textarea → dialog; abort/cancel → no dialog; another tab → dialog.
- **Footer row:** close stays top-right for short and long messages; icon is not part of the announced text; icon accent and left border use the level token; colours are legible in light and dark themes.
- **Demo message and change:** the message fires on Save while a level is selected; `None` emits nothing; the checkbox stays checked and each Save produces a new email value that opens the dialog; Reset restores the old email; 19 fields / 6 groups / radio and checkbox twice.
- **Budget:** `app.min.js` ≤ 8,259 gzip (8,092 baseline; +167 headroom); assets in sync.

---

## Phase A — Preview and schema (no client JS)

Branch: `feature/0.11-preview` (current). Commit per task.

### Task 1: Uptime help and phone pattern

**Files:**
- Modify: `test_server/demo_schema.json`
- Modify: `test_server/test_demo.py`

**Interfaces:**
- Consumes: the schema loader `demo_profile.SETTINGS` / `STATUS`.
- Produces: `STATUS["device"]["uptime"][2]["help"]`; `SETTINGS["owner"]["phone"][2]["attrs"]`.

- [ ] **Step 1: Write the failing schema test**

```python
def test_uptime_help_and_phone_pattern():
    assert "3 seconds" in STATUS["device"]["uptime"][2]["help"]
    phone = SETTINGS["owner"]["phone"][2]
    assert phone["attrs"]["inputmode"] == "tel"
    assert phone["attrs"]["pattern"] == "[0-9+()\\-]{7,20}"
    assert phone["attrs"]["maxlength"] == 20
```

- [ ] **Step 2: Run it and verify it fails**

Run: `pytest test_server/test_demo.py -q`
Expected: FAIL — no `help` on uptime, no `attrs` on phone.

- [ ] **Step 3: Edit the schema**

```json
"uptime": ["text", "Uptime", {"value": "0s", "help": "Refreshed every 3 seconds"}],
"phone": ["tel", "Phone", {"value": "", "help": "Optional; digits, spaces, +, -, ( )", "attrs": {"inputmode": "tel", "pattern": "[0-9+()\\-]{7,20}", "maxlength": 20, "placeholder": "+1 555 0100"}}]
```

- [ ] **Step 4: Run the test**

Run: `pytest test_server/test_demo.py -q` → PASS
Run: `pytest test_server -q` → PASS

- [ ] **Step 5: Commit**

```bash
git add test_server/demo_schema.json test_server/test_demo.py
git commit -m "test: document the uptime tick and constrain the phone field"
```

### Task 2: Drifting mocked RSSI

**Files:**
- Modify: `test_server/demo_profile.py`
- Modify: `test_server/test_demo.py`

**Interfaces:**
- Produces: `DemoRuntime.status()["rssi"]` moves in `-58..-52` on each call while Connected and returns `0` when Idle/Failed; `DemoRuntime._tick` increments.

- [ ] **Step 1: Write the failing test**

```python
def test_status_rssi_drifts():
    demo, ctx, _ = seeded()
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
```

- [ ] **Step 2: Run it and verify it fails**

Run: `pytest test_server/test_demo.py -q`
Expected: FAIL — `rssi` is constant `-55`.

- [ ] **Step 3: Implement**

In `DemoRuntime.__init__`, add `self._tick = 0`.
In `status()`:

```python
self._tick += 1
if self.wifi == "Connected":
    rssi = -55 + ((self._tick * 5) % 7) - 3
else:
    rssi = 0
return {"wifi": self.wifi, "home_ip": self.home_ip, "rssi": rssi, "heap": "180 KB"}
```

The non-Connected branch stays `0`, matching the schema's “RSSI, or 0 when not joined”. `seed()` may leave `_tick` alone; the first tick is 1. The status broadcaster calls `status()` every 3 s, so the value moves on each tick.

- [ ] **Step 4: Run the tests**

Run: `pytest test_server/test_demo.py -q` → PASS
Run: `pytest test_server -q` → PASS

- [ ] **Step 5: Commit**

```bash
git add test_server/demo_profile.py test_server/test_demo.py
git commit -m "test: let the mocked RSSI drift per status tick"
```

### Task 3: Demo message group (Info/Warning/Error on demand)

**Files:**
- Modify: `test_server/demo_schema.json`
- Modify: `test_server/demo_profile.py`
- Modify: `test_server/test_demo.py`
- Modify: `docs/superpowers/specs/2026-11-29-demo-example-design.md` (dated addendum)

**Interfaces:**
- Produces: `SETTINGS["demo"]["level"]` (radio, `none|info|warning|error`, default `none`), `SETTINGS["demo"]["text"]` (text, default `Test message`), `SETTINGS["demo"]["change"]` (checkbox, default false); `DemoRuntime.save()` emits `ctx.message(level, text)` when the level is not `none`, and simulates a server-side email change when `change` was checked.
- Contract: 6 settings groups, 19 fields; `radio`, `text`, and `checkbox` counts increase; `select`/`number` remain twice.

- [ ] **Step 1: Write the failing tests**

Update `test_groups_and_counts`:

```python
assert set(SETTINGS) == {"wifi", "led", "file", "owner", "advanced", "demo"}
assert len(keys) == 19
assert types.count("radio") == 2
assert types.count("checkbox") == 2
assert SETTINGS["demo"]["level"][0] == "radio"
assert [o[0] for o in SETTINGS["demo"]["level"][2]["options"]] == ["none", "info", "warning", "error"]
assert SETTINGS["demo"]["text"][2]["value"] == "Test message"
```

Add runtime tests:

```python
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
        assert ctx.applied["demo.change"] is True
        assert ctx.applied["owner.email"] != old
        assert any("server change" in text.lower() for _, text in sent)
        await demo.reset(ctx)
        assert ctx.applied["owner.email"] == old
        assert ctx.applied["demo.change"] is True
    asyncio.run(run())
```

- [ ] **Step 2: Run and verify failure**

Run: `pytest test_server/test_demo.py -q`
Expected: FAIL — no `demo` group; no emit.

- [ ] **Step 3: Add the schema group**

```json
"demo": {
  "label": "Demo",
  "level": ["radio", "Message level", {
    "options": [["none", "None"], ["info", "Info"], ["warning", "Warning"], ["error", "Error"]],
    "value": "none",
    "help": "Send this message on Save; choose None to stop"
  }],
  "text": ["text", "Message text", {
    "value": "Test message",
    "help": "Shown in the status bar"
  }],
  "change": ["checkbox", "Simulate server change", {
    "value": false,
    "help": "On Save, changes Owner email on the server and opens the change dialog"
  }]
}
```

- [ ] **Step 4: Implement the emit and simulated change in `DemoRuntime.save`**

Add `self._change_count = 0` in `__init__`. In `save()`, after the existing `file.contents` → `file.notes` label update and immediately **before** the existing `self.saved = dict(ctx.applied)` snapshot, add the following block. The message emits on Save; the simulated change happens **after** the snapshot so Reset restores the old email:

```python
level = ctx.applied.get("demo.level", "none")
if level in ("info", "warning", "error"):
    text = ctx.applied.get("demo.text", "")
    if text:
        await ctx.message(level, text)

simulate = ctx.applied.get("demo.change") is True

self.saved = dict(ctx.applied)
self.saved_password = self.password
self.saved_wifi = (self.wifi, self.home_ip, self.rssi)

if simulate:
    self._change_count += 1
    ctx.applied["owner.email"] = "changed%d@example.com" % self._change_count
    await ctx.message("info", "Simulated a server change to Owner email")
```

The server's demo save branch broadcasts after `demo.save`, so the simulated email is pushed. Neither the level nor the checkbox is reset: the client form still shows the selected values, and a server-side reset would appear as a spurious radio/checkbox row in the dialog. The user chooses None or unchecks to stop. The pushed email is not in the saved snapshot, so Reset restores the old value.

- [ ] **Step 5: Verify the spec addendum**

The dated 2026-12-03 Demo-group addendum is already recorded under “Sections and fields” in `docs/superpowers/specs/2026-11-29-demo-example-design.md` (three fields: `level`, `text`, `change`; per-Save message and simulated server change; firmware plan must register the same fields and emit `prsl_message()` from `loop()`). Confirm it matches this task; do not rewrite the historical table or old body.

- [ ] **Step 6: Run the tests**

Run: `pytest test_server/test_demo.py -q` → PASS
Run: `pytest test_server -q` → PASS

- [ ] **Step 7: Commit**

```bash
git add test_server/demo_schema.json test_server/demo_profile.py test_server/test_demo.py docs/superpowers/specs/2026-11-29-demo-example-design.md
git commit -m "test: add the demo message controls"
```

---

## Phase B — Client message system

Branch: `feature/0.11-preview`. Do not start until Phase A is committed. After this phase, `npm run build` and record the gzip delta.

### Task 4: Footer status row with semantic colours

**Files:**
- Modify: `index.html` (footer markup, CSS, tokens)
- Modify: `app.js` (`setStatus`, `showMessage`, `showError`, `clearStatus`, element refs)
- Modify: `tests/setup.js` (body markup)
- Modify: `tests/unit/app.test.js`
- Modify: `tests/e2e/message.test.js`
- Modify: `tests/e2e/app.test.js`, `tests/e2e/ack.test.js` (status selectors)

**Interfaces:**
- Produces: `#status-row` (`data-level="info|warning|error"`, hidden when empty), `#status-icon` (aria-hidden), `#status-text`, `#status-dismiss` (inside the row, top-right), `#status-live` (plain words).
- `setStatus(level, text)` replaces the old `setStatus(text, color)`.

- [ ] **Step 1: Write the failing unit tests**

Replace the `#status-bar` assertions in `describe('showError / clearStatus')`, `describe('showMessage')`, and the dismiss tests. The current branch asserts inline `--prsl-danger-color`/`--prsl-warning-color` styles on `#status-bar`; those become row/level assertions:

```js
it('renders INFO in the status row', function () {
  recv('info', 'Settings saved')
  expect(document.getElementById('status-text').textContent).toBe('Settings saved')
  expect(document.getElementById('status-row').getAttribute('data-level')).toBe('info')
  expect(document.getElementById('status-icon').textContent).toBe('\u2139\uFE0F')
  expect(document.getElementById('status-live').textContent).toBe('Info: Settings saved')
  expect(document.getElementById('status-row').hidden).toBe(false)
})

it('renders WARNING and ERROR with their own icons and levels', function () {
  recv('warning', 'Wi-Fi changed')
  expect(document.getElementById('status-icon').textContent).toBe('\u26a0\uFE0F')
  expect(document.getElementById('status-row').getAttribute('data-level')).toBe('warning')
  recv('error', 'Could not write')
  expect(document.getElementById('status-icon').textContent).toBe('\u2716\uFE0F')
  expect(document.getElementById('status-row').getAttribute('data-level')).toBe('error')
})

it('hides an empty status row', function () {
  window.__test.receiveWSMessage({ data: JSON.stringify({ type: 'message', level: 'info' }) })
  expect(document.getElementById('status-row').hidden).toBe(true)
  expect(document.getElementById('status-live').textContent).toBe('')
})
```

Keep the literal-markup test but assert `#status-text.textContent` and no `img`.

Then migrate **every** remaining `#status-bar` reference in `tests/unit/app.test.js` (grep for `status-bar`): connection/reconnect, `postJSON`, `syncThen`, `processSettings`, `init`, WS reconnect, save/reject routing, status message routing, footer visibility, and any others. Tests that directly set `status-bar.textContent` are only seeding a status line; replace them with `window.clearStatus()`/`window.showError(...)` or set the full row state (`#status-text`, `#status-row.hidden`/`data-level`) rather than leaving the row out of sync. No `#status-bar` reference should remain in tests or setup.

- [ ] **Step 2: Run and verify failure**

Run: `npx vitest run tests/unit/app.test.js -t "status row"`
Expected: FAIL — the new ids do not exist.

- [ ] **Step 3: Replace the footer markup and status-row CSS**

In `index.html`, replace the current footer markup with:

```html
<footer class="sticky-bar bottom">
  <div class="container footer-stack">
    <div id="status-row" hidden>
      <span id="status-icon" aria-hidden="true"></span>
      <span id="status-text"></span>
      <button id="status-dismiss" type="button" aria-label="Dismiss message">×</button>
    </div>
    <div class="footer-actions" role="group">
      <button id="btn-reset" class="secondary" hidden>Reset</button>
      <button id="btn-save-apply" disabled hidden>Save</button>
    </div>
  </div>
</footer>
```

(`#status-live` stays where it is at the top of `<body>`; do not duplicate it.)

In the existing `:root` block, keep the current warning/danger tokens and `{{COLOR_CSS}}`, and add the info token:

```css
--prsl-info-color: light-dark(#0b6bcb, #79c0ff);
```

Do not add `--psl-*` variables or a separate `prefers-color-scheme` block; the existing tokens use `light-dark()` and are overridable through `parasol_config.json`'s `colors` map.

CSS — remove the old `footer` flex rule and replace the current `footer .container`, `#status-bar`, `#status-bar:empty`, and `footer:has(#status-bar:empty)` rules with:

```css
.footer-stack { display: flex; flex-direction: column; align-items: stretch; gap: .35rem; width: 100%; }
.footer-actions { display: flex; gap: .5rem; justify-content: flex-end; }
#status-row {
  display: grid;
  grid-template-columns: auto 1fr auto;
  align-items: start;
  gap: .5rem;
  width: 100%;
  padding: .35rem .5rem;
  border-left: 3px solid var(--status-color, var(--prsl-info-color));
  background: var(--status-bg, transparent);
}
#status-row[hidden] { display: none; }
#status-row[data-level="info"] { --status-color: var(--prsl-info-color); }
#status-row[data-level="warning"] { --status-color: var(--prsl-warning-color); }
#status-row[data-level="error"] { --status-color: var(--prsl-danger-color); }
#status-icon { color: var(--status-color, var(--prsl-info-color)); font-size: 1.1em; line-height: 1.2; }
#status-text { white-space: pre-wrap; overflow-wrap: anywhere; }
#status-dismiss { /* keep the existing ghost/circular styles from index.html */ justify-self: end; }
footer:not(:has(.footer-actions button:not([hidden]))):has(#status-row[hidden]) { display: none; }
```

`#status-icon` takes the level accent; `#status-text` stays the neutral inherited colour. Keep the existing `#status-dismiss` ghost/circular hit-area rules and add only `justify-self: end`. Blades Pico's `[hidden] { display: none !important }` keeps the dismiss button hidden when empty; the explicit `#status-row[hidden]` rule is needed because `#status-row` sets `display: grid`.

- [ ] **Step 4: Implement `setStatus`**

```js
var statusRow = document.getElementById('status-row');
var statusIcon = document.getElementById('status-icon');
var statusText = document.getElementById('status-text');
var statusLive = document.getElementById('status-live');
var statusDismiss = document.getElementById('status-dismiss');

function setStatus(level, msg) {
  var icons = { info: '\u2139\uFE0F', warning: '\u26a0\uFE0F', error: '\u2716\uFE0F' };
  var labels = { info: 'Info', warning: 'Warning', error: 'Error' };
  if (!icons[level]) level = 'info';
  var text = msg || '';
  statusRow.hidden = !text;
  statusRow.setAttribute('data-level', text ? level : '');
  statusIcon.textContent = text ? (icons[level] || icons.info) : '';
  statusText.textContent = text;
  statusLive.textContent = text ? (labels[level] || labels.info) + ': ' + text : '';
  statusDismiss.hidden = !text;
}

function showMessage(level, msg) { setStatus(level, msg); }
function showError(msg) { setStatus('error', msg); }
function clearStatus() { setStatus('', ''); }
```

Remove the old inline `statusBar.style.color` logic; the CSS token owns it. Replace the element refs at the top (`statusBar` → `statusRow`, plus `statusIcon`/`statusText`). Update every production reference: the `init()` guard (`!statusBar` → `!statusRow`), the reboot handler (`statusBar.textContent = 'Rebooting...'` → `setStatus('info', 'Rebooting...')`), and `createRetryButton()` (`document.getElementById('status-bar').after(btn)` → `statusRow.after(btn)`). `postJSON` and `onWSClose` already call `showError`/`clearStatus` and need no direct change.

- [ ] **Step 5: Update `tests/setup.js`**

Replace the old `#status-bar` and standalone `#status-dismiss` markup with the new footer/status-row markup from Step 3 (dismiss moved inside `#status-row`), and keep `#status-live` where it is. Leave the old `#server-changed` bar in `tests/setup.js` until Task 5; the status tests do not use it, and the prompt tests still need it.

- [ ] **Step 6: Run the unit suite**

Run: `npm run test:unit` → PASS (280+ tests)
If `HTMLDialogElement.showModal` is missing in jsdom, add the polyfill from Task 5 Step 3 first.

- [ ] **Step 7: Update the message e2e**

`tests/e2e/message.test.js`: replace `#status-bar` with `#status-text`; assert `#status-row[data-level]`, the icon text, `#status-live` plain words, the dismiss visibility/click, and the dismiss stays in the right column (e.g. `boundingBox().x` greater than the text's `x` for both short and long messages). Assert the computed `border-left-color` and icon `color` are not empty and match the level token. Also check `#status-live` contains plain `Warning: …` words without the icon.

Also migrate the existing `#status-bar` assertions in `tests/e2e/app.test.js` (empty status after save, `Rebooting...`) and `tests/e2e/ack.test.js` (`Rejected: Reject`) to `#status-text` / `#status-row`.

- [ ] **Step 8: Build and run**

Run: `npm run build`
Run: `npm test` → all green (stop any manual demo server first)

- [ ] **Step 9: Commit**

```bash
git add index.html app.js app.min.js src/prsl_assets.c src/prsl_assets.h tests/setup.js tests/unit/app.test.js tests/e2e/message.test.js tests/e2e/app.test.js tests/e2e/ack.test.js
git commit -m "feat: give transient messages a fixed status row"
```

### Task 5: Server-change dialog with a live comparison table

**Files:**
- Modify: `index.html` (dialog markup; remove the `#server-changed` mark and old notif buttons)
- Modify: `app.js` (`onWSMessage`, prompt/show/hide, `updateUI`, `wireButtons`)
- Modify: `tests/setup.js`
- Modify: `tests/unit/app.test.js`
- Modify: `tests/e2e/app.test.js`, `tests/e2e/ack.test.js`, `tests/e2e/message.test.js`

**Interfaces:**
- Produces: `#server-dialog` (`<dialog>`), `#server-dialog-title`, `#server-dialog-table tbody`, `#server-apply`, `#server-keep`.
- Canonical row shape: `{ key: "wifi.ssid", label, local, server }` (`key` is always the flat store key; derive `parts = key.split('.')` for `findField`/`readFormValue`). `rows` include only fields whose `String(local) !== String(server)`.
- `showServerChanges(rows)` updates/opens the dialog; `applyServerChanges()` writes only the rows; `keepMine()` sends only the rows.
- `pendingServer = []` holds the current rows; `serverDialog` is the `<dialog>` element ref.

- [ ] **Step 1: Write the failing unit tests**

Add to the prompt/conflict describes (replace the old bar assertions). Use this helper; `__test.receiveWSMessage` is the exported `onWSMessage`:

```js
function pushSettings(data) {
  window.__test.receiveWSMessage({ data: JSON.stringify({ type: 'settings', _meta: { dirty: true }, data: data }) })
}

it('opens a dialog with a local/server table on an external change', function () {
  // form value 'old'; incoming av 'new'
  pushSettings({ wifi: { ssid: ['text', 'SSID', { value: 'new' }] } })
  var dlg = document.getElementById('server-dialog')
  expect(dlg.open).toBe(true)
  var rows = dlg.querySelectorAll('tbody tr')
  expect(rows.length).toBe(1)
  expect(rows[0].children[0].textContent).toBe('SSID')
  expect(rows[0].children[1].textContent).toBe('old')
  expect(rows[0].children[2].textContent).toBe('new')
})

it('applies only the server rows and keeps other local edits', function () {
  // local Brightness edit; server changes SSID
  // click #server-apply
  expect(ssidEl.value).toBe('new')
  expect(brightnessEl.value).toBe('42')
  expect(document.getElementById('server-dialog').open).toBe(false)
})

it('keeps mine by sending only the rows', function () {
  // mock onWSSend, click #server-keep
  // expect one apply frame for wifi.ssid with the local value
})

it('disables Save while the dialog is open and re-enables after', function () {
  // open dialog -> Save.disabled true; apply -> false
})

it('ignores programmatic Save while the dialog is open', function () {
  // spy on fetch, open dialog, call handleSaveApply(); no POST is made
})
```

Also add:
- a live-update test: open with one row, push a second changed field, assert two rows; push the server value equal to the local value, assert the row disappears and the dialog closes when empty, and assert that resolved key's `lastSent`/baseline updated while another lower local edit remains pending;
- keep an existing coincidental-sync unit case: a push whose value equals the local value with no dialog open performs the silent apply/sync (`lastSent` updates, no dialog);
- a password-masking test for a non-`wifi.password` password field: both columns show `********`;
- edge tests: Escape (`cancel` event) and backdrop clicks do not close the dialog; Save stays disabled while open and re-enables after Apply/Keep; Apply server preserves a lower local edit; Keep mine sends only the rows;
- an XSS test: server value `<img src=x onerror=...>` appears as text and `querySelector('img')` is null.

- [ ] **Step 2: Run and verify failure**

Run: `npx vitest run tests/unit/app.test.js -t "server"`
Expected: FAIL — no dialog.

- [ ] **Step 3: Add the dialog markup and jsdom polyfill**

```html
<dialog id="server-dialog" aria-labelledby="server-dialog-title">
  <article>
    <header><h2 id="server-dialog-title">Server settings changed</h2></header>
    <p>These fields changed on the server while you were here.</p>
    <table id="server-dialog-table">
      <thead><tr><th>Field</th><th>Yours</th><th>Server</th></tr></thead>
      <tbody id="server-dialog-rows"></tbody>
    </table>
    <footer>
      <div role="group">
        <button id="server-keep" class="secondary">Keep mine</button>
        <button id="server-apply">Apply server</button>
      </div>
    </footer>
  </article>
</dialog>
```

In `tests/setup.js`, polyfill before app.js is evaluated:

```js
if (typeof HTMLDialogElement !== 'undefined' && !HTMLDialogElement.prototype.showModal) {
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
}
```

- [ ] **Step 4: Implement the dialog logic**

Add element refs for `serverDialog`, `serverApply`, and `serverKeep`; include `serverDialog` in the `init()` guard. `updateUI`: replace `var pendingChoice = bar && !bar.hidden` with `var pendingChoice = serverDialog && serverDialog.open;` (keep `btnSaveApply.disabled = !showBtn || pendingChoice`). In `handleSaveApply()`, add an early guard before reading pending changes:

```js
if (serverDialog && serverDialog.open) return;
```

This blocks programmatic Save while the dialog is open, not just the disabled button.

`wireButtons`: wire `#server-apply` to `applyServerChanges` and `#server-keep` to `keepMine`. Register `serverDialog.addEventListener('cancel', function (e) { e.preventDefault(); })` once here so Esc never closes it; do not add a backdrop-close handler (native `<dialog>` backdrop clicks do not close it).

`onWSMessage`: keep the existing `changedFields` computation and early return when it is empty. After `updateAV(data)`, add the dialog state machine:

1. **Reset branch first** (preserve existing behavior): if `resetInProgress`, do `applyAV(); syncLS(); resetInProgress = false;`, close the dialog if open via `finishServerDialog()`, remove `aria-busy`, and return. A Reset broadcast must not open the dialog.
2. **Recompute rows** from the union of `pendingServer` keys and `changedFields` keys:
   - index the existing `pendingServer` rows by flat `key`;
   - for each union key: `parts = key.split('.')`; `field = findField(parts[0], parts[1])`; skip if missing;
   - latest server value: use `data[parts[0]][parts[1]][2].value` when present; if absent from a partial push, keep the existing row's `server` value; skip if neither;
   - `local = readFormValue(parts)`; skip if `undefined`;
   - if `String(local) === String(server)`, record `{key: key, server: server}` in `resolved` and drop the row; otherwise push `{key: key, label: field.label, local: local, server: server}` to `nextRows`.
3. **If `nextRows.length > 0`**: if the dialog is already open, sync the `resolved` keys (see below) so a vanishing row does not leave stale `lastSent`/baseline; then call `showServerChanges(nextRows)` (updates table and opens if needed).
4. **Else if the dialog is open**: sync the `resolved` keys, then `finishServerDialog()`. This closes the dialog when its last row resolves.
5. **Else (no rows, dialog not open)**: keep the existing silent coincidental-sync behavior: `applyAV(); syncLS()`. This preserves the existing `onWSMessage` Case 4 test (`lastSent` updates, no dialog).

`syncResolved(resolved)`: for each `{key, server}` entry, derive `parts = key.split('.')`, find the field, set `field.opts.value = server`, set `lastSent[key] = server`, and if `baseline` exists set `baseline[key] = server`. Do not call whole-form `setBaseline()` or repopulate unrelated fields, so lower-down local edits stay pending/Save-visible. (The form value already equals `server` for resolved keys, so no widget rewrite is needed; if a control needs normalizing, `populateFromGroups([{ id: parts[0], fields: [field] }])` touches only that field.)

After any branch, remove `aria-busy` from `configForm`; `showServerChanges`/`finishServerDialog`/`applyAV` own `updateUI()`.

Remove `externalFields`/`conflicts`, `showExternalNotification`, `showConflictPrompt`, `hideNotification`, and `pendingConflicts`. Also remove the old `<mark id="server-changed">` markup, its four `notif-*` buttons/handlers, `.sticky-bar.pending` and `#server-changed[hidden]` CSS, `footer.classList` pending toggles, and the old test exports (`showExternalNotification`, `showConflictPrompt`, `hideNotification`). The `footer` ref and `init()` guard can be dropped if no longer referenced; otherwise leave them only if still needed by other code. Remove the old markup from `tests/setup.js` once tests are migrated.

`showServerChanges(rows)`:
- set `pendingServer = rows` and rebuild the `#server-dialog-rows` tbody with `document.createElement` and `textContent` (`label`, `local`, `server`); derive `parts = row.key.split('.')`, look up `field = findField(parts[0], parts[1])`, and if `field.type === 'password'`, render `********` in both value columns;
- `if (!serverDialog.open) serverDialog.showModal()`;
- call `updateUI()` after opening/updating so Save is disabled while the dialog is open.

`applyServerChanges()` — the baseline is a flat `key → value` object (`setBaseline()` sets `baseline = serialize()`); never call the whole-form `setBaseline()` here:

```js
function applyServerChanges() {
  for (var i = 0; i < pendingServer.length; i++) {
    var row = pendingServer[i];
    var parts = row.key.split('.');
    var field = findField(parts[0], parts[1]);
    if (!field) continue;
    field.opts.value = row.server;
    populateFromGroups([{ id: parts[0], fields: [field] }]);
    lastSent[row.key] = row.server;
    if (baseline) baseline[row.key] = row.server;
  }
  finishServerDialog();
}
```

`finishServerDialog()` closes the dialog (if open), clears `pendingServer`, and calls `updateUI()`. A lower-down local edit keeps its old baseline entry and therefore remains pending/Save-visible.

`keepMine()`:

```js
function keepMine() {
  for (var i = 0; i < pendingServer.length; i++) {
    var row = pendingServer[i];
    var parts = row.key.split('.');
    var field = findField(parts[0], parts[1]);
    if (!field || field.type === 'file') continue;
    sendToServer(row.key, readFormValue(parts));
  }
  finishServerDialog();
}
```

`finishServerDialog()` supplies the close/clear/`updateUI()` after sending. File fields are excluded defensively even though pushed rows are non-file fields.

- [ ] **Step 5: Update the test suites**

Migrate or delete the old prompt/bar tests:
- `tests/unit/app.test.js`: `server-change prompt gates Save`, `notif-keep sends each field via WS instead of direct AV mutation`, `notif-keep-local sends only conflicting fields`, `settings push during visible prompt`, and the `onWSMessage` cases/assertions that reference `#server-changed`/`#notif-*`/`pendingConflicts` → dialog/table assertions.
- `tests/e2e/app.test.js` “shows notification on external change” and “Load button accepts server change” → `#server-dialog`, `#server-apply`; assert the table row contents. Also migrate “Keep button preserves local value” to `#server-keep`. Remove `#notif-*` selectors.
- `tests/e2e/ack.test.js` `#server-changed` hidden checks → `#server-dialog` hidden checks (`toBeHidden()` works because the closed dialog is display:none; do not assert a `hidden` attribute).
- `tests/e2e/message.test.js`: the info message test must not try to fill or focus form fields while the modal dialog is open—split it or resolve the dialog first. Move the external-change prompt assertion to its own test that opens the dialog, verifies the message row is still visible, clicks `#server-keep` or `#server-apply`, and verifies the dialog closes.
- Add e2e coverage: Apply server preserves a lower local edit; Keep mine sends only the row; Save disabled while open; Escape/backdrop do not close. For “Keep mine sends only the row”, read `/api/test/apply-log` (clear it before the test or read after the preceding apply settles) and assert the only key added is the dialog row's key, e.g. `wifi.ssid`.

- [ ] **Step 6: Run and verify**

Run: `npm run test:unit` → PASS
Run: `npm test` → PASS (stop the manual server first)
Expected: the old bar is gone; all prompt tests use the dialog.

- [ ] **Step 7: Commit**

```bash
git add index.html app.js app.min.js src/prsl_assets.c src/prsl_assets.h tests/setup.js tests/unit/app.test.js tests/e2e/app.test.js tests/e2e/ack.test.js tests/e2e/message.test.js
git commit -m "feat: confirm server changes in a live dialog"
```

### Task 6: Same-tab upload suppression

**Files:**
- Modify: `app.js` (`startUpload`, `finishUpload`, `onWSMessage` suppression)
- Modify: `test_server/demo_profile.py` (message copy)
- Modify: `test_server/main.py` (test-only `/api/test/reset-demo`)
- Modify: `test_server/test_demo.py` (reset-demo endpoint test)
- Modify: `tests/unit/app.test.js`
- Create: `tests/e2e-demo/upload.test.js`
- Create: `playwright.demo.config.js`
- Modify: `package.json` (the `test:e2e:demo` script and the `test` chain)

**Interfaces:**
- `ownUpload = { key: <file store key>, snapshot: serialize(), label: <current file-field AV value> }` or `null`.
- Not consumed by the upload's intermediate `_meta.uploading`/PUT-`finally` broadcasts (they still carry the old file label); consumed on the first settings push whose file-field value differs from `ownUpload.label`.
- Dev-only `window.__test` accessors for `ownUpload` (getter/setter) and `finishUpload` so unit tests can inspect/trigger them.

- [ ] **Step 1: Add the demo e2e harness and write the failing tests**

The default Playwright server runs the shipped schema; the demo upload/text pair only exists in demo mode. Add a separate config and script:

`playwright.demo.config.js` (mirror the `LD_LIBRARY_PATH` block from `playwright.config.js`):

```js
import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir: './tests/e2e-demo',
  workers: 1,
  fullyParallel: false,
  use: { baseURL: 'http://127.0.0.1:8011' },
  webServer: {
    command: 'PARASOL_DEMO=1 uvicorn test_server.main:app --host 127.0.0.1 --port 8011',
    port: 8011,
    reuseExistingServer: !process.env.CI,
  },
})
```

Add to `package.json`: `"test:e2e:demo": "playwright test -c playwright.demo.config.js"`, and append `&& npm run test:e2e:demo` to `test`. Put these tests in `tests/e2e-demo/upload.test.js`; do not add them to `tests/e2e/`, which runs the default schema.

Add a test-only `POST /api/test/reset-demo` endpoint in `test_server/main.py` (404 when not in demo mode; since the module-level `demo` is `None` outside demo mode, check `if demo is None: raise HTTPException(404)`). In the endpoint: `global demo`; cancel/quiesce the **old** runtime's pending join task (`demo._cancel_join()` and clear its `_join_task`), clear `nvs_store`/`applied_store`/`status_store` and `_apply_log`, create a fresh `DemoRuntime`, assign it to `demo`, call `demo.seed(nvs_store, applied_store, status_store)`, set `_dirty = False`, and `await broadcast_settings()`. Both demo test files' `beforeEach` should call `/api/test/reset-uploads` and `/api/test/reset-demo` (not only `/api/settings/reset`, which restores the last saved snapshot and would retain demo controls saved by an earlier test). Add a pytest for the endpoint (using the existing `PARASOL_DEMO=1` subprocess pattern) covering reset and the 404 in default mode.

`tests/e2e-demo/upload.test.js`:

```js
import { test, expect } from '@playwright/test'

const NOTES = Buffer.from('hello')

test.beforeEach(async ({ request }) => {
  await request.post('/api/test/reset-uploads')
  await request.post('/api/test/reset-demo')
})

async function uploadNotes(page) {
  await page.goto('/#file')
  await page.waitForSelector('#config-form:not([aria-busy])')
  await page.setInputFiles('[name="file.notes"]', {
    name: 'notes.txt', mimeType: 'text/plain', buffer: NOTES,
  })
  await page.locator('#file\\.notes-upload').click()
}

test('own upload applies silently and keeps Save', async ({ page }) => {
  await uploadNotes(page)
  await expect(page.locator('#file\\.notes-msg')).toHaveText('Uploaded')
  await expect(page.locator('[name="file.contents"]')).toHaveValue('hello')
  await expect(page.locator('#server-dialog')).toBeHidden()
  await expect(page.locator('#btn-save-apply')).toBeVisible()
})

test('editing the textarea during a slow upload shows the dialog', async ({ page, request }) => {
  await request.post('/api/test/upload-delay', { data: { ms: 1500 } })
  await uploadNotes(page)
  await expect.poll(async function () {
    return (await (await request.get('/api/test/upload-state')).json()).uploading
  }, { timeout: 5000 }).toBe(true)
  await page.locator('[name="file.contents"]').fill('edited during upload')
  await expect(page.locator('#server-dialog')).toBeVisible({ timeout: 10000 })
  await expect(page.locator('#server-dialog tbody')).toContainText('Contents')
})

test('a second tab still gets the dialog', async ({ page, context }) => {
  const page2 = await context.newPage()
  await page2.goto('/#file')
  await page2.waitForSelector('#config-form:not([aria-busy])')
  await uploadNotes(page)
  await expect(page2.locator('#server-dialog')).toBeVisible({ timeout: 10000 })
  await expect(page2.locator('#server-dialog tbody')).toContainText('Contents')
})
```

Add unit tests in `tests/unit/app.test.js`: `startUpload` sets `ownUpload` with `{key, snapshot, label}`; `finishUpload('Upload cancelled')` and other failure strings clear it (`finishUpload('Uploaded')` does not); a push lacking the key does not consume it; a push with the old file label (the `_meta.uploading` intermediate broadcast) does not consume it and opens no dialog; the upload-complete push (new label) consumes it, updates `file.contents`/label via `updateAV`+`applyAV`, keeps Save visible, and opens no dialog; with an edited textarea snapshot it clears the flag and opens the dialog. Expose the dev-only `__test` hooks before writing these tests.

- [ ] **Step 2: Run and verify failure**

Run: `npm run test:e2e:demo -- -g "own upload"`
Expected: FAIL — the dialog appears on a same-tab upload.

- [ ] **Step 3: Implement the flag**

Declare `var ownUpload = null;` near the other client state.

In `startUpload(key)`, before the POST:

```js
ownUpload = { key: key, snapshot: serialize(), label: avOf(key) };
```

`avOf(key)` returns the current file-field AV value (e.g. `notes.txt`); `serialize()` excludes file fields, so `label` is needed to distinguish the upload's intermediate broadcasts from the completed upload push.

In `finishUpload(f, msg)`: if `msg !== 'Uploaded'` set `ownUpload = null` (covers Upload failed, Upload cancelled, HTTP errors, device restarting/timeout, etc.). On success (`'Uploaded'`), leave `ownUpload` for the matching server push; the push may arrive before or after the XHR response.

In `onWSMessage`, after `syncFileLabels(data)` and immediately before building `changedFields`:

```js
if (ownUpload) {
  var og = ownUpload.key.split('.');
  var pushedField = data[og[0]] && data[og[0]][og[1]];
  if (pushedField) {
    var pushedLabel = pushedField[2] ? pushedField[2].value : undefined;
    if (String(pushedLabel) !== String(ownUpload.label)) {
      var sameForm = JSON.stringify(serialize()) === JSON.stringify(ownUpload.snapshot);
      ownUpload = null;
      if (sameForm) {
        updateAV(data);
        applyAV();
        syncLS();
        dirty = metaVal(msg, 'dirty', '_dirty') === true;
        configForm.removeAttribute('aria-busy');
        updateUI();
        return;
      }
    }
  }
}
```

Key points:
- If the push lacks `ownUpload.key`, do nothing (leave `ownUpload` set).
- If the pushed file-field value still equals `ownUpload.label`, this is an intermediate upload/lock broadcast (including the `_meta.uploading` true/false pushes and the PUT `finally` push), so ignore it for suppression and leave `ownUpload` set.
- Only when the file-field value changes (upload completed) consume `ownUpload`. If the form is unchanged since upload start, `updateAV(data)` copies the uploaded values (including `file.contents` and label) into the AV, then `applyAV()` writes them to the DOM, `syncLS()` refreshes lastSent, and `dirty` keeps Save visible. If the form changed (snapshot mismatch), fall through to the normal dialog path (the edit is preserved and shown).
- Do not test only `data[group][key]` existence: full settings pushes always contain the file field, including the intermediate broadcasts.

Add dev-only hooks in the existing `if (typeof __DEV__ === 'undefined' || __DEV__)` `window.__test` block:

```js
Object.defineProperty(window.__test, 'ownUpload', { get: function () { return ownUpload; }, set: function (v) { ownUpload = v; }, enumerable: true, configurable: true });
Object.defineProperty(window.__test, 'finishUpload', { value: finishUpload, enumerable: true, configurable: true });
```

- [ ] **Step 4: Update the upload message copy**

In `DemoRuntime.upload_end`, change `"notes.txt uploaded — click Load or Keep"` to `"notes.txt uploaded — Save to keep"`. The historical spec sentence is superseded by the dated addendum in `docs/superpowers/specs/2026-11-29-demo-example-design.md`; do not rewrite old body text.

- [ ] **Step 5: Run and verify**

Run: `npm run test:unit` → PASS
Run: `npm test` → PASS (the new e2e included)
Run the manual demo preview and verify no dialog after a same-tab upload.

- [ ] **Step 6: Commit**

```bash
git add app.js app.min.js src/prsl_assets.c src/prsl_assets.h test_server/demo_profile.py test_server/main.py test_server/test_demo.py tests/unit/app.test.js tests/e2e-demo/upload.test.js playwright.demo.config.js package.json
git commit -m "fix: apply a same-tab upload without a misleading prompt"
```

### Task 7: Demo group runtime test (client path)

**Files:**
- Create: `tests/e2e-demo/demo.test.js` (the demo config from Task 6)

**Interfaces:**
- The preview's Demo group is visible in the form; setting it and Save shows the message.

- [ ] **Step 1: Add the test**

Include the demo reset `beforeEach` (same as `tests/e2e-demo/upload.test.js`, using `request.post('/api/test/reset-uploads')` and `request.post('/api/test/reset-demo')`):

```js
import { test, expect } from '@playwright/test'

test.beforeEach(async ({ request }) => {
  await request.post('/api/test/reset-uploads')
  await request.post('/api/test/reset-demo')
})

test('the Demo group fires a warning on Save', async ({ page }) => {
  await page.goto('/')
  await page.locator('#demo summary').click()
  await page.locator('[name="demo.level"][value="warning"]').check()
  await page.locator('[name="demo.text"]').fill('Boom')
  await page.locator('#btn-save-apply').click()
  await expect(page.locator('#status-text')).toHaveText('Boom')
  await expect(page.locator('#status-row')).toHaveAttribute('data-level', 'warning')
  await expect(page.locator('[name="demo.level"][value="warning"]')).toBeChecked()
})
```

- [ ] **Step 2: Add the server-change demo test**

```js
test('the Demo group can simulate a server change and open the dialog', async ({ page }) => {
  await page.goto('/')
  await page.locator('#demo summary').click()
  await page.locator('[name="demo.change"]').check()
  await page.locator('#btn-save-apply').click()
  await expect(page.locator('#server-dialog')).toBeVisible()
  await expect(page.locator('#server-dialog tbody')).toContainText('Email')
  await page.locator('#server-apply').click()
  await expect(page.locator('[name="owner.email"]')).toHaveValue(/changed\d+@example\.com/)
})
```

- [ ] **Step 3: Run**

Run: `npm run test:e2e:demo -- -g "Demo"` → PASS

- [ ] **Step 4: Commit**

```bash
git add tests/e2e-demo/demo.test.js
git commit -m "test: cover the demo warning and server-change paths"
```

### Task 8: Measure, regress, and record

**Files:**
- Modify: `app.min.js`, `src/prsl_assets.c/h`
- Modify: `CHANGELOG.md` (existing `## Unreleased` section only; leave `0.10.0` untouched)
- Verify (or update if implementation drifted) the dated addenda in `docs/superpowers/specs/2026-12-17-message-row-and-change-dialog-design.md` and `docs/superpowers/specs/2026-11-29-demo-example-design.md`

- [ ] **Step 1: Measure**

Run:

```bash
wc -c app.min.js
gzip -9 -c app.min.js | wc -c
```

Expected: gzip ≤ **8,259**. If above, apply the trim list, in this order, and re-measure:
1. Shorten the dialog copy and/or demo help text.
2. Remove duplicated lookups/helper code or long string literals in the new JS without changing behavior.
3. If still over, stop for a budget decision; do not silently exceed the cap.

Do not change the required `Field | Yours | Server` table columns, the all-or-nothing buttons, or Agreed Decision 1 to get under the cap.

- [ ] **Step 2: Full suite**

Run: `npm test` (native, vitest, Playwright, and the demo e2e script)
Run: `pytest test_server -q`
Expected: all green.

- [ ] **Step 3: Assets**

`npm run build` has already run; confirm `git status` shows no stale `src/prsl_assets` after the final build.

- [ ] **Step 4: Update the changelog**

Add bullets to the existing `## Unreleased` section (below the CSS/colors bullet) for:
- the message row and dialog redesign,
- the demo message controls,
- the preview schema fixes,
- the measured JS size and the gzip delta from 8,092.

The dated spec addenda are already recorded in `docs/superpowers/specs/2026-12-17-message-row-and-change-dialog-design.md` and the superseded specs (`2026-11-29-demo-example-design.md` included); verify they match the implemented behavior and update them only if the implementation drifted. Do not rewrite historical spec bodies.

Do not change the `0.10.0` section or `library.json`.

- [ ] **Step 5: Commit**

```bash
git add app.min.js src/prsl_assets.c src/prsl_assets.h CHANGELOG.md
git commit -m "build: record the 0.11 preview message work"
```

---

## Out of scope

- `examples/demo` firmware implementation, the `prsl_add_action()` API, and the serial `msg` console (0.11 firmware plan).
- The static showcase / `showcase/mock.js`.
- The 0.10.0 hardware gate, tag, and install URLs.
- URL normalization for `www.` (the scheme requirement stays).
- Per-row conflict resolution (all-or-nothing was chosen).

## Execution order

1. Phase A (Tasks 1–3) on `feature/0.11-preview`, commit each; no client bytes.
2. Phase B (Tasks 4–7) on the same branch. Do Tasks 4 and 5 sequentially; Task 6 depends on the dialog; Task 7 after the demo group.
3. Task 8 is the gate; if the gzip measurement exceeds 8,259, stop and report rather than merging.
4. Run the whole-branch review after Task 8, then finish the branch.
