# Demo example, preview, and static showcase

Date: 2026-11-29
Status: approved (2026-11-30)
Target release: 0.11.0 (the 0.10.0 library release is decoupled; see Release sequencing)

## Why

Parasol's examples are snippets: each demonstrates one path and none of them
looks like a device someone would actually own. That leaves three gaps:

- the real-hardware verification pass needs a realistic build that exercises
  every field type, status fields, upload, save/reset, and teardown;
- a developer evaluating Parasol has no complete, adaptable starting point;
- there is no way to try the UI in a browser without installing anything or
  reading code.

This design adds one shipped example that fills the first two roles, a way to
preview its exact UI in the test server, and a static, backend-free showcase
built from the same UI.

## Goals

1. A complete `examples/demo` PlatformIO project for a classic ESP32 that is
   about the ESP32 itself: join a Wi-Fi network, drive an LED, upload and edit
   a text file, read device status.
2. All 14 settings field types used at least once; `radio`/`select`,
   `switch`/`checkbox`, and `text`/`textarea` are placed so their differences
   are visible. `select` and `number` appear twice: LED output and log level,
   mono and RGB pins. `is_status` rows cover the device readouts.
3. Preview the same schema and the same UX in the test server, without
   flashing and without disturbing the e2e fixture schema.
4. Real behavior on device: Wi-Fi join with an always-available management AP,
   NVS persistence, LittleFS text round trip, PWM LED, transient messages, and
   a small serial console.
5. Security layers 1 and 2: WPA2 management AP with a random per-device
   passphrase, and a Wi-Fi password that is masked after apply, never
   rebroadcast, and never logged.
6. Readable, well-commented code and a concise README, because users are
   expected to adapt this example. Comments explain the non-obvious decisions;
   the code is no larger than it needs to be.
7. A drift guard so the preview cannot silently disagree with the firmware.
8. Fix the four client behaviors that would otherwise make the demo's headline
   moments look broken (see UI fixes).
9. A static, backend-free showcase on GitHub Pages, built from the real UI and
   driven by an in-browser mock, so anyone can try the look and feel in one
   click.

## Non-goals

- OTA / `Update` end-to-end. `examples/ota` already covers it; the demo must
  stay safe to reflash from the browser.
- File download. The backlog records it as an application-level feature.
- TLS or NVS encryption. The current ESPAsyncWebServer/AsyncTCP stack has no
  TLS on ESP32 (`beginSecure()` is compiled out), and NVS encryption needs
  eFuse provisioning. Document the residual risk instead.
- Authentication, multi-user sessions, or an internet-facing deployment.
- Board-specific peripherals beyond the LED. Both LED drivers are compiled in
  and the output is a runtime choice; the pins are runtime settings.
- mDNS, a scan UI, or factory-reset semantics.
- A hosted backend for the showcase. It is a static site with an in-browser
  mock; no server to run, secure, or pay for.
- New library APIs or wire-format changes.

## Anti-goals

- A demo that looks real but does nothing. Every field either has an effect on
  the device or is honestly documented as stored-only.
- A test rig disguised as an example. Test hooks are minimal, named, and
  documented.
- A preview that drifts from the firmware.
- A showcase that forks the UI or drifts from the real page.
- Locking the user out of the UI: the management AP never goes away, and the
  serial console can clear saved credentials.

## Constraints

- ESP32, Arduino core 2.0.x (`ledcSetup` / `ledcAttachPin` / `ledcWrite`),
  ESPAsyncWebServer 3.12.x, cJSON from the core.
- One radio: AP and STA share a channel. A successful STA join can move the AP
  and briefly drop its clients. The WebSocket reconnect handles this.
- Text and uploaded file capped at 2 KB.
- `prsl_stop()` is terminal. It deinitializes the store, closes the WebSocket,
  ends the listener, and nulls the server pointer; `prsl_init()` would be
  required again, and HTTP handlers already registered on the
  `AsyncWebServer` would be duplicated. No restart command.
- The test server's default schema is the Playwright fixture; it must not
  change.
- The board model is deferred. Defaults must be sane on a generic devkit.
- The showcase must run from a static host with no backend and no network
  calls.

## Approaches considered

**A. Preview-first with a shared schema contract (chosen).** Put the demo
schema in one JSON file, consumed by the test server and the static showcase,
and add demo behaviors behind an environment flag. Iterate the look, then write
`examples/demo` to match. A CI script compares the C registrations to the
JSON. Cost: two representations (C and JSON) and a guard. Benefit: matches the
preview-first workflow, keeps the preview fast, avoids Python/JS drift, and
leaves the showcase example idiomatic C++.

**B. Firmware-first, device as the preview.** One source of truth and no
drift, but every label or layout change costs a flash, and the work cannot
start until a board is available. Rejected because the user explicitly wants
the look settled in the browser first.

**C. Single-source JSON schema.** Define the demo once and generate either the
Python profile or a C header. Removes drift, but the shipped example stops
being idiomatic C++ and every user copying it inherits a generator step.
Rejected: a teaching example must read like normal firmware.

## The device

A small "ESP32 control panel": the device shows what it is, joins your
network, lets you drive its LED, and stores a text note. Nothing pretends to
be a product.

### Sections and fields

Settings fields (every type at least once; `select` and `number` twice):

| Section | Field | Type | Default | Effect on device |
|---|---|---|---|---|
| Wi-Fi | SSID | `text` | empty | Joins this network on Save |
| Wi-Fi | Password | `password` | empty (masked) | Joins this network on Save; stored in NVS |
| Wi-Fi | Auto-join on boot | `checkbox` | on | Joins the saved network at boot |
| LED | Output | `select` | Mono | Mono PWM or RGB (WS2812); switches live |
| LED | Mono pin | `number` | 2 | PWM pin when Output = Mono |
| LED | RGB pin | `number` | 4 | WS2812 data pin when Output = RGB |
| LED | Brightness | `range` | 128 | PWM duty, or scale for the RGB pixel |
| LED | Color | `color` | `#ff9500` | RGB output only; stored and printed in Mono |
| LED | Mode | `radio` | Solid | Solid / Blink |
| LED | Enabled | `switch` | on | Immediately enables/disables the LED |
| File | Notes | `file` | none | Uploads a `.txt`, max 2 KB |
| File | Contents | `textarea` | sample text | Editable; Save writes it to LittleFS |
| Owner | Email | `email` | empty | Stored; echoed by `status` and on Save |
| Owner | Phone | `tel` | empty | Stored; echoed by `status` and on Save |
| Advanced | Log level | `select` | Info | Error / Warn / Info / Debug; gates chatter |
| Advanced | Manifest URL | `url` | empty | Stored; echoed by `status` and on Save |

Status fields (`is_status`, all in a **Device** section):

| Field | Type | Source |
|---|---|---|
| Chip | `text` | `ESP.getChipModel()` + revision |
| MAC | `text` | `WiFi.macAddress()` |
| Uptime | `text` | `millis()` formatted |
| Free heap | `text` | `ESP.getFreeHeap()` in KB |
| AP IP | `text` | `192.168.4.1` |
| Home IP | `text` | STA address, or `—` |
| Wi-Fi | `text` | Idle / Joining / Connected / Failed: reason |
| RSSI | `number` | STA RSSI, or `0` when not joined |

`Enabled` is the only off switch; `Mode` is Solid or Blink. `Output` selects
the driver; both pins stay editable so each mode remembers its own wiring.
Hidden networks are not offered: Arduino's `WiFi.begin()` has no hidden-SSID
parameter on this core, and a checkbox that does nothing would violate the
anti-goal.

#### Addendum (2026-12-03): Demo message controls

A sixth settings group, **Demo**, is added for manual review of the message and
server-change paths (the historical table above is unchanged):

| Section | Field | Type | Default | Effect on device |
|---|---|---|---|---|
| Demo | Message level | `radio` | None | `none/info/warning/error`; on Save, emit `prsl_message(level, text)` while a level other than None is selected; selecting None stops it |
| Demo | Message text | `text` | `Test message` | Message body (shown in the footer status row) |
| Demo | Simulate server change | `checkbox` | off | On Save, after the saved snapshot, set Owner email to a unique `changedN@example.com`, emit an info line, and push so the browser opens the server-change dialog |

The selected level stays as-is after Save (the user chooses None to stop); the
`change` checkbox is one-shot: when it was checked on Save it is reset to
`false` before the saved snapshot, so the push includes `change: false` and the
dialog shows that server-side reset alongside the Owner email row. Choosing
Apply server unchecks it; the next Save is clean unless the user checks it
again. Reset restores the old Owner email and keeps `change: false` because
the simulated change happens after the saved snapshot. Because that simulated
change is not in the snapshot, the demo remains dirty after Save so Save stays
available for another check/save (`changed2@example.com`, …); Reset clears the
dirty state after restoring the snapshot. The LED Enabled help is `Turn the
LED on or off without changing its settings`. The 0.11 firmware plan must
register the same fields and emit `prsl_message()` from `loop()`.

Schema papercuts fixed in the same preview: Uptime help is
`Refreshed every 3 seconds`; Phone gets
`pattern="[0-9+()\-]{7,20}"`, `inputmode="tel"`, `maxlength="20"`, and
placeholder `+1 555 0100`; mocked RSSI drifts within `-58..-52` per status
tick while Connected and stays `0` when Idle or Failed. The demo upload
message is `notes.txt uploaded — Save to keep`.

### Boot

1. Load NVS values into the store via `on_get` callbacks.
2. Start the management AP: SSID `parasol-demo-XXXX` (last two MAC bytes, so
   several boards can coexist), WPA2. The passphrase is 16 random hex
   characters, grouped `xxxx-xxxx-xxxx-xxxx`, generated on first boot and
   stored in NVS. It is printed in the boot banner and can be reprinted with
   `ap`.
3. Print both addresses: AP `192.168.4.1`, STA once connected.
4. If credentials exist and auto-join is on, start the STA join. Otherwise
   stay AP-only until Save.

The boot banner is the first serial output. The README tells users who
re-flashed with an erase to forget the old `parasol-demo-*` network, because
the passphrase is regenerated.

### Wi-Fi state machine

The AP is always up and a join never replaces it. Joins happen only at boot
(when auto-join is on) and on Save.

- Boot: join after a 1-second settle delay, if enabled.
- Save: if the SSID or password changed and credentials are valid, schedule a
  join 5 seconds out. `loop()` emits one `prsl_message` per second —
  `Joining HomeNet in 5 s…` down to 1 — then calls `WiFi.begin()`. The Save
  response and ack have flushed long before. The final message can be lost
  when the AP changes channel; the durable status row is the source of truth.
- Saving an empty SSID clears the saved network and returns to Idle. It is the
  UI equivalent of `forget`, so a mistyped network is never a dead end.
- A non-empty password shorter than 8 characters is rejected on apply
  (`8–63` is the WPA2 range); a non-empty SSID with no stored password also
  fails.
- Retries: three attempts, 10 seconds apart. `WiFi.setAutoReconnect(false)`;
  the demo owns retries so the AP is not scanned continuously. On failure the
  status reads `Failed: password` / `Failed: not found` / `Failed: timeout`,
  a warning message fires, and the next Save or reboot retries.
- After a successful join, a drop is retried the same way; the AP remains.
- Log level never gates the AP passphrase print, warnings, errors, save/upload
  results, or console replies.

### Credentials and masking

The Wi-Fi password is a secret with one owner: the firmware.

- The field applies on blur, so the real value crosses the wire once, before
  Save. That one submission is protected by WPA2 on the AP or home network.
- `on_set("wifi.password")` copies the submitted value into a static buffer,
  sets the store value to `********`, and marks dirty.
- `on_get` returns `********` when a password is stored, empty otherwise.
- Empty or the mask means "unchanged"; the mask is never written to NVS.
- `on_save` writes the real buffer to NVS only when a new secret was captured.
- From then on, the real value never appears in a server-pushed settings
  payload, an ack, a `prsl_message`, or serial output. A second browser only
  ever sees the mask.
- Trade-off: a literal eight-asterisk WPA2 key cannot be entered. Documented.
- `forget` on the serial console clears the saved SSID and password, sets the
  status to Idle, and disconnects, so a typo is never a dead end.

### LED

Both drivers are compiled into one binary; `Output` chooses which one is
active at runtime. No dependency: Arduino-ESP32 2.0.x provides
`neopixelWrite()` for the single-wire WS2812 pixel, and LEDC is in the core.

- Mono: LEDC channel 0, 5 kHz, 8-bit; brightness maps 0–255 to duty.
  `ledcSetup`/`ledcAttachPin` on the Mono pin.
- RGB: `neopixelWrite(RGB pin, r, g, b)`, with `#rrggbb` parsed once and each
  channel scaled by brightness.
- Changing `Output` stops the old driver (detach the PWM pin, or write black to
  the old pixel), then starts the new one using that mode's pin. Changing a
  pin stops the old driver first.
- The inactive pin is guarded in firmware, not just by help text. If its
  `on_set` sees a value that differs from the stored one, it emits an info
  message ("Switch LED output to Mono/RGB to change this pin") and **discards**
  the value by returning `ESP_OK` without writing. The store keeps the old
  value and the client's ack snaps the widget back. An unchanged value is
  accepted silently, so a Save that includes all fields never trips the guard.
- Discard, not rejection: a rejected `on_set` in a save body fails the whole
  save (`PRSL_SAVE_REJECTED`), while a discard counts as applied and lets the
  save proceed. This is the library's discard pattern and a useful thing for
  readers to see.
- The field still looks editable because the client cannot conditionally
  disable it; `attrs` is applied once at render and `serialize()` reads
  disabled inputs. A `data-disabled-when` client feature would be a separate
  slice, deferred until someone needs a true disabled state.
- Both pins share the safety check: require a value and reject 6–11 (SPI
  flash), 0/12/15 (boot strapping), and anything outside 0–33. Pin 2 stays
  allowed because it is the onboard LED on most classic devkits; the RGB
  default is 4.
- `Mode` is Solid or Blink (500 ms from `loop()`); `Enabled` is the only off
  switch. Color affects RGB only and is stored and printed in Mono.
- The README's "what you need" lists a WS2812 pixel as optional: the Mono
  default works on a bare devkit, and the RGB output is one select away.

### File round trip

- Upload accepts `.txt`, max 2 KB, idle timeout 15 s.
- `META`: reject wrong extension or oversize before writing.
- `END`: read the uploaded text into a 2 KB buffer, set `file.contents` in the
  store, set the file label to `notes.txt (pending)`, mark dirty, push, and
  emit a message. The push opens the server-change prompt, and Save is
  disabled until the user chooses (see Client fixes). **Load** fills the
  textarea with the upload; **Keep** discards it.
- `Save`: write the textarea value to `/notes.txt` in LittleFS only if it
  differs from the last saved copy, change the label to `notes.txt`, and
  confirm on serial and in a message. Save is only possible after the prompt
  is resolved, so the upload can no longer be overwritten by an accidental
  click.
- Flash behavior: the uploaded text lives in a 2 KB RAM buffer, and the
  textarea value lives in the store (also RAM). LittleFS is written once on
  Save, never on upload, apply, or the status tick. NVS and LittleFS are
  separate partitions: settings and the AP passphrase go to NVS, the note
  never does. Settings still commit to NVS on Save; that is their persistence
  point.
- `Reset`: discard the pending upload and reload the last saved file and
  settings. The temp buffer is never written before Save.
- `ABORT`: discard the temp buffer; never touch `/notes.txt`.
- The serial `text <line>` command writes `/notes.txt`, reloads the textarea,
  pushes, and emits a message. Because this is a device-originated change, the
  browser opens the server-change prompt and blocks Save until the user
  chooses; the message tells the user to click Load. This is the intended
  last-write-wins behavior, not a bug.

Cap: 2 KB for both the file and the textarea. Longer content is rejected with
a clear message, not truncated.

### Save, Reset, Reboot

- Save persists all settings to NVS, writes the file, updates the label,
  clears dirty, and emits `Saved N settings` (or a file-specific line).
- Reset is **undo**: re-read NVS values and `/notes.txt`, push the restored
  payload, and emit `Changes discarded — Reset is not a factory reset`.
- Reboot emits `Rebooting…`, delays briefly so the response can flush, and
  calls `esp_restart()`. The client reconnects automatically (see UI fixes).
- `on_save`, `on_reset`, and `on_reboot` never call `prsl_stop()`.

### Status

An `is_status` group is pushed every 3 seconds: uptime, free heap, RSSI, Wi-Fi
state, and the home IP. Chip, MAC, and AP IP are set once at boot. Status
payloads stay small; no file contents or owner data are included.

### Serial console

115200 baud, line-based, runs from `loop()`. Unknown commands print `help`.

| Command | Effect |
|---|---|
| `help` | List commands |
| `text <line>` | Write the line to `/notes.txt`, reload the textarea, push, message |
| `msg <level> <text>` | Fire `prsl_message` (`info`, `warning`, `error`) |
| `status` | Print settings and status values, including owner fields |
| `ap` | Reprint the management AP SSID and passphrase |
| `scan` | List visible 2.4 GHz networks (AP may blip) |
| `forget` | Erase saved SSID/password; stay AP-only |
| `stop` | `prsl_stop()`, then reboot after 2 s |

`stop` is a documented test hook for the hardware gate: it covers the
`prsl_stop()` mid-upload path without a second sketch. `scan` and `stop` are
labelled as test/troubleshooting helpers, not general features.

### Security summary

Layer 1: WPA2 management AP with a random per-device passphrase. This keeps
radio-range outsiders off the AP and out of the air traffic, including the one
time the Wi-Fi password crosses the wire.

Layer 2: the real password is sent once by the browser on apply, then masked;
it is never rebroadcast, logged, or returned to any client, and it is written
to NVS only on Save.

Residual, documented in the README:

- HTTP is plaintext. A LAN peer who knows the home WPA2 key (or an on-path
  attacker) can read the one submission. TLS is not available on this server
  stack.
- NVS is unencrypted; physical access to flash reveals stored secrets.
- The Owner and Manifest URL fields are stored and echoed only.

## Client fixes (app.js)

> **Superseded UI (2026-12-17):** the server-change prompt, Load/Keep copy,
> conflict prompt, top banner, and `#status-bar` described below are replaced
> by the footer status row, server-change dialog
> (`Field | Yours | Server`, Apply server / Keep mine), and same-tab upload
> suppression in `2026-12-17-message-row-and-change-dialog-design.md`. The
> Save gate, stale-connection clear, range readout refresh, and reboot
> reconnect fixes remain. The deferred `ownUpload` option is now active. The
> historical body below is unchanged.

Two headline moments — the Wi-Fi join and the file upload — would look broken
because of client behavior, not firmware. Four small fixes are in scope, each
with a test and a gzip measurement.

These cannot be solved in the example alone:

- the stale connection error lives in `ws.onopen`, which the firmware cannot
  reach; a device-side "Connected" message would not clear the bar before the
  user reads it;
- an upload cannot make Save safe from the firmware side. Committing at `END`
  and not pushing leaves the textarea stale, and a save-side reconciliation
  would hide the data loss without fixing the prompt. The client must refuse
  to save while the user's decision is outstanding.

Both are pre-existing Parasol UI gaps; the demo just makes them visible.

1. **Clear the connection error on reconnect.** `ws.onopen` is empty today, so
   "Connection lost. Retrying…" survives a successful reconnect. Clear the
   bar on open and reset the retry counter.
2. **Disable Save while the server-change prompt is open.** Today the bar asks
   the user to Load or Keep, but Save stays clickable and posts the old text,
   silently discarding the upload. No new flag is needed: `updateUI()` already
   owns the button's hidden/disabled state, so add the bar's visibility as a
   condition (`btnSaveApply.disabled = !showBtn || pendingChoice`). Call
   `updateUI()` from `hideNotification()` so the button returns after either
   choice. The same gate protects the conflict prompt.
3. **Refresh the range readout when a value is populated.** The `<output>`
   next to a range only updates on `input`, so after load/Reset it shows the
   HTML default while the thumb sits elsewhere.
4. **Reconnect after a reboot.** The page stays dead by design today. Schedule
   a reconnect about 8 seconds after a successful reboot POST; if the device
   is not back, the normal retry ladder takes over.

Defaults keep the demo clear of the invalid-field trap: both pins are required
with min/max, email and URL are optional and empty by default (empty is valid),
and help text shows a full URL with a scheme.

Budget: measure each fix; keep the total at or below +250 gzip. If it
overshoots, drop fix 4 first (document "reload the page" instead) and re-measure.

### Deferred option: own-upload auto-apply (A)

If the extra click after an upload turns out to annoy real users, an
`ownUpload` flag can make the next settings push apply silently: set it when an
upload starts, consume it on the next settings push (apply values, sync file
labels, refresh the baseline, skip the prompt), and clear it on abort or
failure. It is deferred because it adds state across two async events, and
`localUploading` cannot serve: that flag clears when the HTTP response arrives,
which can race the WebSocket push. The Save gate stays either way; A is a
convenience on top, not a safety mechanism.

## Test-server preview

### Selection

`PARASOL_DEMO=1 uvicorn test_server.main:app --port 8000` serves the demo
profile; without the variable the current e2e schema is used, byte-for-byte.

`test_server/demo_profile.py` loads `test_server/demo_schema.json` and adds:

- the schema's own seed values, which show every widget in a representative
  state;
- hooks for demo behavior.

The JSON is wire-shaped (the test server's `SETTINGS`/`STATUS` format), so the
static showcase can use the same file. The firmware remains the source of
truth; the drift guard compares the example against this JSON.

`test_server/main.py` grows a small profile switch and calls hooks only in demo
mode. The default path must remain unchanged; the existing pytest and
Playwright suites are the regression check.

### Preview behavior

- Upload `END`: read the text, set `file.contents`, set the pending label, and
  emit a message. The preview exercises the prompt and the Save gate: Load
  fills the textarea, Keep discards it.
- Apply/Save: mask the password, persist to the in-memory store, emit a
  message, clear dirty.
- Reset: restore the last saved snapshot (undo), not the seed dict.
- Status ticker: fake uptime/heap/RSSI and plausible AP/STA IPs and Wi-Fi
  state.
- `msg` lines mirror what the firmware would send at the same moment.
- `wifi.password` is **not** `required` in the demo profile; the e2e profile's
  `required: true` would hide Save after the first interaction.
- No security behavior is simulated; the preview is a mock. It cannot show the
  AP, the serial console, or the channel blip, so it stays a maintainer review
  tool and is not part of the user-facing README.

### Wi-Fi simulation (both mocks)

The test server and the static mock share one deterministic model, so the
preview looks like the firmware without real radio state.

State: `Idle`, `Joining`, `Connected`, `Failed`, plus a Home IP.

- Save, not apply, triggers a join, matching the firmware.
- Empty SSID: clear the saved network, cancel any timer, go `Idle`, emit
  `Wi-Fi cleared`.
- Otherwise, if SSID or password changed: emit the 5-second countdown
  messages, wait 1.5 s, then:
  - SSID contains `5g` (case-insensitive) → `Failed: not found`, because the
    ESP32 is 2.4 GHz only;
  - otherwise → `Connected`, Home IP `192.168.1.42`, and a success message.
- A non-empty password shorter than 8 characters is rejected on apply with
  `8–63 characters`; an SSID with no stored password also fails.
- One attempt is simulated. The firmware's three retries and a genuinely wrong
  password are hardware behavior and are not faked.
- Reset (undo) restores the saved Wi-Fi state and cancels a pending countdown.
  Reboot cancels the timer and leaves the last state; the mock does not
  simulate a real rejoin.
- Status pushes update the `Wi-Fi` and `Home IP` rows; messages travel the
  normal paths (`prsl_message` on device, the test server's broadcaster, the
  fake socket in the mock).
- Seeds show `HomeNet`, connected, `192.168.1.42`, so the preview looks
  configured. The firmware's own default is empty/Idle; the mocks are a
  showcase, not a boot simulation.
- Test server: `demo_profile.py` hooks the save body, schedules an `asyncio`
  task for the countdown, and supplies the status fields. It prints the same
  lines to its terminal.
- Static mock: the same state machine in `mock.js`, driven by the fake
  `fetch` save and `setTimeout`; every transition is also written to
  `console.log` as simulated serial output.

Covered by the pytest demo smoke and the showcase Playwright test: Idle →
countdown → Connected, empty SSID → Idle, and the `5g` failure.

### Drift guard

`scripts/check_demo_schema.py` parses the registration calls in
`examples/demo/src/main.cpp`:

- `prsl_add_group("id", "Label")`
- `prsl_add_field(TYPE, "group", "key", "Label", ...)`
- `prsl_add_field_opts(TYPE, "group", "key", "Label", options, n, ...)`
- `prsl_add_file_field("group", "key", "Label", ...)`

It compares group id/label, field key/label, and type mapping against
`test_server/demo_schema.json`. Registration calls stay one per line to keep
the parse simple. The test server and the static showcase both consume that
JSON, so there is no Python/JS copy to drift.

What it cannot check automatically — range bounds, select/radio choices,
defaults, attrs, help text — is covered by a short parity checklist in the PR
description. That is the accepted cost of approach A.

## Static showcase (GitHub Pages)

### Intent

Someone reading the repo or the release notes can click one link and use the
demo UI — Save, Reset, Reboot, LED, file upload, status, messages — with no
hardware, no server, and no checkout.

### Approach

Build a static copy of the real UI and give it a fake device in the browser.
No fork of `app.js` or `index.html`: the build copies the same files the device
serves, so the showcase cannot show a different UI.

- `showcase/mock.js` loads before `app.min.js` and replaces `WebSocket`,
  `fetch`, and `XMLHttpRequest` with an in-browser simulation.
- The mock serves the initial settings payload, answers `action:"apply"` with
  an ack and a settings push, handles save/reset/reboot, accepts an upload
  (reads the file locally, reports progress, sets the pending textarea and
  file label, pushes), ticks status every 3 s, emits `type:"message"` lines,
  masks the password after apply, and rejects unsafe LED pins.
- The mock also mirrors the firmware's user-meaningful serial lines to
  `console.log` with a `[parasol-demo]` prefix: boot, Wi-Fi join/countdown,
  save, reset, upload, and messages. It does not log every status tick or
  every apply, and it never logs the password. DevTools becomes the showcase's
  serial monitor; the banner says so. The real firmware never sends its serial
  log to a browser.
- `scripts/build_showcase.py` renders the `index.html` placeholders (including
  `{{COLOR_CSS}}` from `parasol_config.json`), copies `app.min.js`,
  `pico.jade.min.css`, logo and favicon, inlines the schema, injects
  `<script src="mock.js">`, adds a simulated-device banner, and writes `_site/`.
- Nothing calls the network. If a request slips through, the showcase test
  fails on the failed request.

Alternatives rejected: a separate simplified UI (would not show the real look
and feel, and doubles maintenance); hosting the Python test server (a backend
to run, secure, and pay for); Mock Service Worker (adds a dependency and cannot
intercept WebSockets).

### Schema sharing

`test_server/demo_schema.json` is the single preview schema. The test-server
demo profile loads it; the showcase build inlines it; the firmware is still the
source of truth, and the drift guard compares C to the JSON. One JSON means
there is no Python/JS schema copy.

### Hosting and exposure

`.github/workflows/pages.yml` builds on every push to `main` (and manually) and
deploys `_site/` with GitHub Actions Pages. The README gets a **Try it** link;
the example README points at it too. The site tracks `main`, not tags, so it
always shows the current UI. Enabling Pages with the "GitHub Actions" source is
a one-time repository setting, documented in the workflow header.

The page carries a banner: *"Simulated device — this is the real Parasol UI
with a mock backend. Nothing leaves your browser. Open DevTools → Console for
simulated serial output. Get the code →"*. The mock never contacts a device,
and no credentials are real.

### Limits

The showcase cannot demonstrate the serial console, the management AP, the
channel blip, or real persistence. It exists to show the look and the
interaction model, not to prove firmware behavior. Behavioral parity with the
demo is best-effort and guarded by one Playwright test; it is not a protocol
conformance suite.

### Verification

- `python3 -m http.server` over a clean `_site/` loads the page with no backend.
- All six sections render; status rows tick; no console errors or failed
  requests.
- Edit a field → Save appears; Save → message and dirty cleared.
- Upload a `.txt` → prompt appears, Save disabled; Load → textarea fills; Save
  → label updates; Reset → undo.
- Reboot → simulated drop and automatic reconnect.
- Wi-Fi: `Home5G` → countdown, then `Failed: not found`; `HomeNet` →
  countdown, then `Connected` and a Home IP; empty SSID → `Idle`.
- DevTools Console shows the simulated serial lines (boot, join, save, upload)
  and never a password.
- The banner is visible, and the README link resolves after the first deploy.

## Documentation

### Code

- File header: what the example is, what it demonstrates, and a short
  "adapt this" guide.
- One configuration block near the top: AP SSID prefix, default pins, limits,
  timings, namespace names. No magic numbers outside it.
- One file, a handful of static functions, no classes and no generic
  abstraction. Readable beats exhaustive: the shortest code that shows the
  behavior, not a framework.
- Comments only where the reason is not obvious — masked secret, discard,
  undo reset, transactional save, exactly-once ABORT, dirty discipline. No
  line-by-line narration and no comment that repeats the code.
- Reuse one LED apply helper for both outputs and one log helper for serial
  output. Keep the file around 500 lines including comments; past roughly 600,
  remove duplication before adding another layer.
- The serial console is one line parser and one switch, not a command
  framework. Test hooks (`stop`, `scan`) stay small and labelled.
- Use the Arduino/IDF APIs directly. Wrap LittleFS, NVS, or LEDC only when the
  same call sequence repeats.

### README

Order matters: success must be possible without a home network, so LED and
file come before Wi-Fi.

1. What this is — one paragraph; a real ESP32 settings UI to adapt, not a
   product, no login; link the static showcase so readers can try it first.
2. What you need — classic ESP32 DevKit, USB data cable, the onboard mono LED
   on GPIO2 (or an LED + 220 Ω), optionally a WS2812 pixel for the RGB output,
   PlatformIO, a phone/laptop, and optionally a 2.4 GHz WPA2 network.
3. Before you flash — unauthenticated UI on AP and LAN; AP passphrase on
   serial, stored in NVS; erasing flash changes it (forget the network);
   credentials and notes are stored in plaintext.
4. Flash and connect — `pio run -t upload`, `pio device monitor -b 115200`,
   copy SSID/passphrase (or type `ap`), join, open `http://192.168.4.1`.
5. First run, each with an observable result:
   - Device rows tick.
   - LED: Mono output, pin 2; brightness changes it; Blink; Save; Reboot;
     still set. Switch to RGB with a WS2812 on pin 4 to see Color work.
   - File: upload `notes.txt`; the change prompt appears and Save is
     disabled; click Load; the textarea fills; edit; Save; Reboot; persists.
   - Wi-Fi (optional): SSID/password; Save; countdown; page may blip and
     reconnect; Wi-Fi says Connected and Home IP appears. If not, see
     Troubleshooting.
   - Serial: `help`, `text …`, `msg info …`, `status`, `ap`, `forget`.
   - Reset discards unsaved changes (not a factory reset); Reboot restarts and
     the page reconnects.
6. What Save means — apply is live per field on blur; Save persists; dirty
   drives the button; an applied value is lost on reboot if not saved. If the
   server changes a field, Save waits until you choose Load or Keep.
7. Verification checklist as tick boxes, with Wi-Fi marked optional.
8. Adapting it — register before init; `is_status` + broadcast; `on_set`
   validates and sets dirty, `on_save` persists, `on_reset` reloads; rejections
   surface only as "Rejected: <label>", so log the reason; don't block in
   callbacks; `prsl_stop()` only from the main loop; file commit policy; safe
   GPIO pins; link to `API_REFERENCE.md`.
9. Troubleshooting — can't join the AP (forget network, `ap`), page loads but
   no Save (dirty/validity), join fails (2.4 GHz/WPA2, retype, `scan`),
   LED dark (pin/active level), no serial port (driver/baud), "Cannot connect"
   (wait, Retry, reload), reboot page (auto-reconnect or reload).
10. Security — short version plus a pointer to `examples/secure` and why it is
    still not internet-safe.

## Files

- `examples/demo/platformio.ini` — standalone project; `lib_deps` points at the
  repo for development and documents the release-tarball alternative.
- `examples/demo/src/main.cpp`
- `examples/demo/README.md`
- `test_server/demo_profile.py`
- `test_server/demo_schema.json` (shared by the test server and the showcase)
- `test_server/main.py` (profile switch + hooks)
- `test_server/test_demo.py` (profile loads, upload fills textarea, save
  message, masked password, reset undo)
- `scripts/check_demo_schema.py`
- `showcase/mock.js` (in-browser device simulation)
- `scripts/build_showcase.py` (renders and assembles `_site/`)
- `.github/workflows/pages.yml` (build and deploy the showcase)
- `tests/showcase/` + `playwright.showcase.config.js`
- `app.js` (the four fixes) and their tests
- `.github/workflows/ci.yml` (build the example, run the drift guard)
- `docs/BACKLOG.md`, `README.md`, `CHANGELOG.md`
- doc corrections found during design: `examples/secure/README.md` and its spec
  (`beginSecure()` is unavailable on ESP32), `docs/reference/field-format.md`
  (`textarea` works as a status field), and the `prsl_stop()` restart note.

## Release sequencing

Order of work:

1. **Client fixes first.** The four `app.js` fixes and their tests on their own
   branch off `main`, with a measured gzip delta. Merge before anything builds
   on them; the preview branch sits on top.
2. **0.10.0, minimal and honest.** Bookkeeping (backlog refresh and the three
   documentation corrections), a CHANGELOG entry for the client fixes and the
   0.10 wire change, the README install URL, and a short migration note for
   `type:"error"` → `type:"message"`. The tag waits for one hardware session
   using the existing `examples/ota`, `examples/upload`, and `examples/basic`
   plus a small temporary `prsl_stop()` sketch; the install URLs move to
   `v0.10.0` after the tag. Presentation, the full stability/semver essay, and
   PlatformIO publishing move to 0.11.
3. **Test-server preview.** The demo schema JSON, the demo profile, and the
   look-and-feel iteration. Runs after the client fixes and may overlap with
   the 0.10 documentation.
4. **Review checkpoint.** Desktop and narrow widths, every section, every
   field type, the upload prompt with Save gated, the Wi-Fi countdown, and the
   message bar. On approval the schema freezes as the firmware contract.

Later, in a separate plan: `examples/demo`, the static showcase, 0.11.0 docs
and presentation, the demo hardware session, and the 0.11.0 release.

The static showcase deploys from `main` once the firmware and preview schema
are stable; it is not tied to a tag.

## Hardware verification checklist (0.11.0)

- Boot banner first: chip, MAC, AP SSID/passphrase, IPs.
- Join the AP with the printed passphrase; open 192.168.4.1.
- Every section renders; all 14 field types appear; `select` and `number`
  appear twice; status rows tick.
- Bad pin (0, 7, 12, 15, 40) is rejected on either pin; mono pin 2 drives the
  onboard LED.
- Mono: brightness, mode, and enabled take effect; blink is visible.
- RGB: switch Output with a WS2812 on pin 4; color, brightness, blink work;
  switching back stops the pixel and restarts PWM. Editing the inactive pin
  snaps back with an info message and leaves the stored value unchanged;
  switching output then uses the stored pin.
- Wrong Wi-Fi password: `Failed: password`, warning message, AP reachable.
- Correct credentials + Save: countdown, join, Home IP appears, Wi-Fi status
  Connected; the page reconnects and the stale connection error is gone.
- Password shows `********` after apply; serial never shows it; a second
  browser sees only the mask.
- Upload a `.txt`: prompt appears, Save is disabled; Load fills the
  textarea and re-enables Save; Keep discards the upload and re-enables Save;
  Save writes; Reset undoes an edit; reboot persists.
- Oversize/abort upload: exactly one ABORT; `/notes.txt` untouched.
- `text` command pushes the value; the browser offers Load; the message says so.
- `forget` erases credentials and returns to AP-only.
- `stop` during an upload aborts it once and reboots.
- Reset restores persisted values; Reboot reboots and the page reconnects.
- Range readout matches the thumb after load and Reset.

## Open calls left to the builder

Exact labels and help strings, blink period, retry spacing, seed values, the
sample note text, console parsing details, the test-server hook structure, the
mock's message timing, and the banner copy. None of these change the shape
above. Conditional field disabling (`data-disabled-when`) is deferred until a
user needs it.
