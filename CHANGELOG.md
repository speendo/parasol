# Changelog

## 0.13.1
- Fix scroll jumps on mobile when the browser's dynamic toolbar resizes the viewport during scrolling: the responsive nav now refits only on width changes, and measuring the full link row clips horizontal overflow so it can never widen the page. Added e2e regression coverage for height-only resize scroll stability and measurement containment.

## 0.13.0
- BREAKING (wire): `PRSL_PASSWORD` fields are write-only. Settings/status/sync/ack payloads carry boolean `set` (plus `clearable: false` when `clear_disabled` is set) instead of `value`; apply/Save treat omitted/missing/empty as keep, a non-empty string as set, and `null` as explicit clear (`PRSL_VAL_NULL`); acks report boolean set state. Client renders stored bullets, adds opt-out Clear, omits passwords from Save bodies, and sequences Clear/Save around in-flight password applies. Firmware must keep the store synced; never log/echo secrets; exact bullet-mask string is reserved.
- BREAKING (HTTP/WS): mutating JSON POST routes (`/api/settings/save`, `/api/settings/reset`, `/api/system/reboot`, `/api/button`, upload preflight) require `Content-Type: application/json` and return `415 Expected application/json` otherwise before parsing/applying the body. `/api/events` WebSocket upgrades reject a present `Origin` that is not exact `http(s)://<Host>` (case-insensitive, including non-default port) with `403 Forbidden origin`; missing `Origin` is allowed for non-browser clients and `Origin: null` is rejected. No CORS headers or `OPTIONS` handling are added.
- Security/examples/docs: `examples/basic` AP uses `CHANGE-ME-AP` (replace before use); quick-start security note covers AP password, no auth/plain HTTP, and `examples/secure`; skill install section resolves a published tag and follows that tag's README. Cross-origin, write-only password, example, and skill tests updated.
- Verification/footprint: full native/pytest/npm/PIO gates pass; write-only password footprint recorded in `docs/release/0.13-footprint.md` (`app.min.js` 35,470 raw / 11,672 gzip; total gzip 25,273 vs 24,168 budget, overage accepted by user decision); manual checklist in `docs/release/0.13-hardware.md` is unrun.

## 0.12.0
- New server-owned buttons: register with `prsl_add_button()`, update label/help/variant/outline/enabled with `prsl_set_button()`, and invoke with `POST /api/button`. Handlers are rejected for unknown, disabled, or already-running actions; buttons never enter values, dirty state, Save/Reset, or status.
- New replaceable choices: `prsl_add_field_opts()` accepts initial select/radio options and editable text suggestions (validating type/status/count/duplicates before adding the field); `prsl_set_field_options()` replaces lists at runtime with library-owned copies. Group snapshots now include ordered button entries alongside fields.
- Wire additions: `["button", label, opts]` settings entries, `type:"button"` patches, and `type:"options"` patches. Existing field value handling is unchanged; custom clients must ignore button entries in values.
- Client: accessible client-rendered suggestion combobox for editable text with options (no native datalist dependency); options patches update forms without touching values or drafts. Client gzip: `index.html` 2,460 + `app.min.js` 10,500 + `pico.jade.min.css` 11,141 = 24,101 bytes vs 23,297 baseline (**+804**, budget 1,024, deterministic `gzip -9 -n`).
- Examples: new focused `examples/wifi` (management AP, async Scan suggestions, Save-only persistence, explicit Join, failure/cooldown/busy handling); `examples/demo` reaches preview/showcase parity for Wi-Fi scan/join buttons and suggestions. Both examples start scans with `esp_wifi_scan_start()` and complete via `ARDUINO_EVENT_WIFI_SCAN_DONE`, avoiding Arduino's premature async scan timeout while connected; verified on ESP32-S3 with 16 networks in ~4.2 s.
- Docs and adoption: rewritten canonical `API_REFERENCE.md`, split `WS_PROTOCOL.md`/`docs/reference/`/`docs/guides/quick-start.md`, portable `skills/parasol/SKILL.md` with README install paths, and self-describing release packaging (`scripts/package_release.py`).
- Tests/release: reference, skill, package-guard, native option-validation, and schema parity coverage; ESP32-S3 hardware record in `docs/release/0.12-hardware.md`; hardware scan bug fixed in `examples/demo` and `examples/wifi`.

## 0.11.0
- Release: document the pre-1.0 stability policy, normalize “Wi-Fi” wording across defaults/docs, and add the inline navigation divider.
- UI: replace archived Pico CSS 2.1.1 with the maintained Blades CSS Pico fork v3.1.4. Keep the `/pico.jade.min.css` path; add configurable `colors` in `parasol_config.json` with Jade defaults, plus semantic `--prsl-warning-color`/`--prsl-danger-color` tokens.
- Client: replace the status bar and top server-change banner with a fixed footer status row (`[icon] [message] [×]`) using semantic `--prsl-info-color`/`--prsl-warning-color`/`--prsl-danger-color` level tokens and a plain-word live region. Server changes now open a native `<dialog>` with a live `Field | Yours | Server` table (password-masked, text-only cells), all-or-nothing Apply server / Keep mine actions, a Save gate (including programmatic Save), and no Escape/backdrop dismissal.
- Client: same-tab uploads apply silently when the form is untouched (intermediate `_meta.uploading` broadcasts are ignored until the upload label changes); an edit during upload opens the dialog, and other tabs still get it.
- Preview schema: add Demo message controls (Info/Warning/Error radio, text, simulated server change), uptime refresh help, constrained phone input (`pattern`, `inputmode`, `maxlength`, placeholder), and drifting mock RSSI while Connected.
- Tests: add the demo-mode Playwright config/script (`test:e2e:demo`) and `/api/test/reset-demo`; upload message copy is now “Save to keep”.
- Static showcase: add `showcase/mock.js` (in-browser mock device with no network calls), `scripts/build_showcase.py` (builds the real UI into `_site/`), a GitHub Actions Pages workflow, and showcase Playwright tests (`test:e2e:showcase`).
- JS budget: `app.min.js` 23,521 raw / 8,241 gzip vs 8,092 baseline = **+149 gzip**, inside the 8,259 cap.
- Demo firmware: add the standalone classic-ESP32 `examples/demo` project (schema-matching settings/status registrations, masked Wi-Fi credentials with retry/countdown state machine, NVS + LittleFS persistence, mono PWM/WS2812 LED, Demo message/server-change controls, serial console) plus `scripts/check_demo_schema.py`, pytest drift-guard coverage, a CI example build, README, and `docs/release/0.11-hardware.md`. An optional `esp32s3` PlatformIO environment supports ESP32-S3 DevKitC-1 N16R8 boards with their onboard RGB LED.

## 0.10.0
- New `prsl_message(level, message)`: broadcast a transient INFO / WARNING / ERROR line to every connected browser. Not stored, no ack, no effect on dirty state. The text is capped at `PRSL_MSG_MAX` (512 bytes); longer text returns `ESP_ERR_INVALID_ARG` before any allocation.
- Client: messages render in the status bar with `ℹ️` / `⚠️` / `✖️`, WARNING in amber and ERROR in red. The bar is a polite live region (`role="status"`) and carries a dismiss button. `clearError()` is renamed `clearStatus()`; a message arriving during a save is no longer erased by the save completing.
- BREAKING (wire): protocol failures no longer use `type:"error"`. Invalid JSON, a missing/non-numeric apply `i`, invalid `data`, and a missing sync `i` now send `{"type":"message","level":"error","message":"..."}`. The client's `type:"error"` branch is removed.
- Correctness: the save handler's OOM fallback answers 500 with an initialized message; a sync reply that omits a recovering key drops it instead of re-arming; `prsl_stop()` is documented as a shutdown call (never from `on_save`/`on_reset`/`on_reboot`/`on_upload`) and a stopping guard rejects new HTTP/WS work during teardown. Reconnect-with-unsaved-edit and busy-state failure tests added.
- Server: `prsl_msg_build()` is host-testable and owns the frame cap, level mapping, and cJSON failure checks.
- Specs: `2026-11-13-prsl-message-design.md`, `2026-11-15-0.10-message-followups-design.md`.
- New `prsl_disconnect_clients()`: closes every open WebSocket, wire-neutral. Client ids are snapshotted before closing because `close()` can erase the live list; `prsl_stop()` uses the same path. Used by the secure example on login/logout so a replaced session cannot keep sending `action:"apply"`.
- Client: the reconnect error clears when the socket opens, range readouts follow programmatic updates, Save is blocked while the server-change prompt is open, and a reboot reconnects after 8 seconds.
- JS budget: `app.min.js` 23,556 raw / 8,084 gzip vs 0.9.0 at 22,737 raw / 7,808 gzip. The four client fixes add +253 raw / +75 gzip over the pre-fix build (23,303 / 8,009), inside the +250 gzip cap.

## 0.9.0
- BREAKING (wire): `action:"apply"` now requires a numeric `i`. A message without one is a protocol error — nothing is applied, nothing is broadcast, and the sender gets `type:"error"` (no ack is possible, because there is nothing to correlate to).
- New `type:"ack"` sent to the sender of every apply, including no-ops and all-rejected batches, and written before the resulting settings broadcast. `d` carries the decided `"group.key"` → value **read back from the store after `on_set`**, so transforms, discards, and fields with no `on_set` all report what is actually stored; `e` names the rejected key with reason `"rejected"`.
- Rejections stay abort-on-first for both WS apply and Save; `d` reports the untouched tail fields with their current stored values, so "never attempted" is not mistaken for "applied as sent".
- New `action:"sync"` recovery request: the standard settings payload goes to the requester only, tagged with the same `i`. Ordinary broadcasts still carry no `i`, so a reply is recognized exactly rather than as "the next push".
- Client: acks settle batches by key, not by value; `lastSent` adopts the decided value; transforms and discards update the widget silently when the user has not typed since; a rejection reverts the field and keeps it retryable. Batches settle independently, so one outstanding batch no longer blocks another, and `_meta` is applied before the in-flight guard so the Save button cannot stall.
- Client: bounded recovery ladder — `ack_timeout_ms` (default 5000, set in `parasol_config.json` and emitted as `<meta name="parasol-ack-timeout">`), then at most one `action:"sync"`, then at most one resend per key, then adopt the store value and stop. An unanswered sync is terminal.
- Server: the WS message handler moves to host-testable `src/prsl_ws_handle.c` (`prsl_ws_handle()`); `src/prsl_ws.cpp` is now glue.
- Server: `setCloseClientOnQueueFull(true)` disconnects a client whose send queue fills instead of silently dropping messages; the page reconnects with backoff.
- Docs: `WS_PROTOCOL.md` (required `i`, `ack`, `sync`, new state machine, queue policy), `API_REFERENCE.md` (ack guarantee, `on_set` idempotency and display contract), README, backlog. Spec: `docs/superpowers/specs/2026-11-11-client-ack-correlation-design.md`.
- JS budget: `app.min.js` 22,737 raw / 7,808 gzip vs `main` 20,877 raw / 7,218 gzip = **+1,860 raw / +590 gzip**, inside the +1.0 KB gzip target. (`gzip -9` on stdin, so no filename/mtime header; a bare `gzip -9 -c app.min.js` prints 7,819.)

## 0.8.0
- Generic file upload: `PRSL_FILE` field type + `prsl_add_file_field` / `prsl_file_opts_t` / `prsl_upload_t` / `prsl_upload_cb_t`. `prsl_add_field(PRSL_FILE, ...)` returns `ESP_ERR_INVALID_ARG`.
- Upload lifecycle `META → CHUNK* → END/ABORT` with an exactly-once `ABORT` guarantee (META/CHUNK rejection, END error, transport drop, idle timeout, and `prsl_stop()` each deliver `ABORT` exactly once; never after a successful `END`).
- HTTP surface: `POST /api/upload/<group>/<key>` (advisory preflight) + `PUT /api/upload/<group>/<key>?name=…&type=…` (raw body). Device-enforced guards: `max_size`, basename-only name (≤ 127 bytes, no `/`, `\`, control chars, `.`/`..`), `accept` filter, required `Content-Length` (`411`), one upload at a time (`409`).
- Settings payloads now carry a `_meta` box (`dirty`, `show_reset`, `show_reboot`, `uploading`) as the only meta container; `_meta.uploading` is device-global (true from first `META` until `END`/`ABORT`) and present in every settings payload.
- Upload lock: Save/Reset/Reboot and other uploads return `409` while an upload is active; the client disables those controls in every tab from `_meta.uploading`.
- `prsl_stop()` aborts an in-flight upload safely from another task (stopping flag + upload mutex); full save/reset/reboot quiescing is deferred to 1.0 (`docs/BACKLOG.md`).
- Examples: `examples/simple` (minimal JSON), `examples/ota` (respond then reboot), `examples/upload` (temp file → dirty → Save/Reset); compile-checked in CI.
- Docs: `API_REFERENCE.md`, `WS_PROTOCOL.md`, `docs/reference/field-format.md`, and the spec now cover the field type, wire `_meta`, and the HTTP contract.
- JS budget: `app.min.js` 20,877 raw / 7,218 gzip vs 0.7.0 baseline 15,857 / 5,522 = **+5,020 raw / +1,696 gzip**. This is 396 gzip above the original +1.3 KB target and 196 above the +1.5 KB review threshold; the remaining overage is the required upload lock, `_meta`, and local file-field UI.

## 0.7.0
- Responsive nav: always-present ☰ device menu; section links collapse into it on narrow screens (replaces the flex-wrap layout and the "System" dropdown); ☰ vertically centered with the nav and a hairline divider above the Reboot action.
- BREAKING: typed value pipeline — `on_set` now receives a `prsl_val_t *`; add `prsl_set_val`, `prsl_get_int`, `prsl_get_float`, `prsl_get_bool`. No JS/wire change.
- Reject `_`-prefixed group IDs at registration (`ESP_ERR_INVALID_ARG`).
- Add `prsl_stop()` lifecycle teardown (symmetric with `prsl_start`).
- Make `prsl.h` self-contained (payload builder moved to `src/prsl_store.h`).
- Switch dependency to the maintained `esp32async/ESPAsyncWebServer` fork; ship pre-baked assets + `scripts/generate_assets.py` regen with a CI drift guard.
- Fix ESP-IDF asset generation: CMake now delegates to `scripts/generate_assets.py` (the old CMake generator corrupted assets through CMake list handling; output is now byte-identical to the committed assets).
- Docs: `on_set` ownership contract, dirty sharp edge, typed getters, registration-order note.
- Verified merged quick-fix batch (issues 8/9/14/15, native harness) against this spec.
- Spec: docs/superpowers/specs/2026-09-02-architectural-decisions-design.md

## 0.6.4
- Fix prsl.h self-containment + const-correctness (compiles standalone in C/C++)
- Restore native C test harness (store + json unit tests)
- Fix /api/settings/save handler: chunked body accumulation, no data wrapper
- Show Reset only while dirty and `on_reset` is registered; reset clears _dirty
- aria-busy on Save during POST round-trip
- Replace C99 compound literals in docs + example
- Mobile nav horizontal scroll fix
- Documentation: prsl_get string-only, dead-Save warning, _-prefix reservation, PlatformIO setup, troubleshooting

## 0.6.3
- Fix reboot status-bar race with WS close handler

## 0.6.2
- Fix test-server _dirty recomputation and _show_reset broadcast

## 0.6.1
- Cache attrs JSON at registration (avoid re-parse on every push)
- Extract prsl_apply_body; dedup JSON body iteration
- prsl_add_field delegates to prsl_add_field_opts
- Mark stale design specs as superseded
- Document prsl_reset, prsl_has_reset, prsl_has_reboot
- Fix prsl_get TOCTOU (hold mutex, copy into static buffer)
- Hold store mutex during serialization
- Add MIT license

## 0.6.0
- Reboot button — nav dropdown + confirmation modal
- Shared `prsl_build_settings_payload()` helper eliminates triplicated settings payload construction
- `_show_reboot` flag in WS settings payloads (mirrors `_show_reset`)
- `POST /api/system/reboot` endpoint + `prsl_reboot_cb_t` callback type
- Removed `GET /api/settings` HTTP endpoint — reset flow relies on WS push
- Reset flow simplified: `processSettings()` clears `resetInProgress`

## 0.5.1
- Flatten library to repo root
- Release tarball creation in CI
- Remove cJSON git submodule (resolved by build systems)
- Fix ASSETS_SRC path for flat layout

## 0.5.0
- Developer-driven dirty flag (`prsl_set_dirty`)
- Typed setters: `prsl_set_str`, `prsl_set_int`, `prsl_set_float`, `prsl_set_bool`, `prsl_set_null`
- Reset button with `_show_reset` wire flag and `prsl_reset_cb_t` callback
- Recursive mutex for save transaction re-entry
- `always_show_save` config via `<meta>` tag
- `on_save` callback (replaces commit callback)
- `on_reset` callback
- WS apply uses `prsl_set_str`; `on_set` owns the write
- Notif-keep-local: re-send only conflicting fields, not entire form
- Save handler passes all field types to save callback

## 0.4.0
- Status variables with `prsl_field_opts_t.is_status`
- Form validation with `aria-invalid` and keep-open accordions
- Group name labels (labelFromKey fallback)
- Nav image + favicon support
- Checkbox indeterminate state
- Phase 4 wire format: groups with field arrays
- WebSocket notification bar for external changes
- Conflict resolution with Keep Local / Accept Server
- FreeRTOS mutex for thread-safe AV store access

## 0.3.0
- Module return pattern refactor
- Save handler rewrite with heap pairs and batching
- Caller-provided buffer for save payloads
- Naming drift fixes (purge stale `prsl_v1_*` names)
- E2E timing fixes

## 0.2.0
- Struct-based `prsl_field_opts_t` for per-field callbacks
- `prsl_get_cb_t` and `prsl_set_cb_t` callback types
- `prsl_init()` takes `on_save` callback
- CI pipeline and documentation

## 0.1.0
- Initial release
- ESP32 web-based configuration UI
- Pico CSS rendering of settings forms
- WebSocket protocol for real-time sync
- Checkbox revival and form validation
- Group registration and field types
