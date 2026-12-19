# 0.11 Demo Firmware and Verification Scaffolding Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the standalone `examples/demo` classic-ESP32 firmware matching the frozen `test_server/demo_schema.json` contract, plus a CI drift guard, host-testable checks, and the documented manual hardware gate.

**Architecture:** One Arduino-framework PlatformIO sketch (`examples/demo/src/main.cpp`) registers the frozen six settings groups + `device` status group, uses NVS for settings and AP passphrase, LittleFS for `/notes.txt`, LEDC/`neopixelWrite` for the LED, and a small loop-driven Wi-Fi/retry and serial-console state machine. No new library API or wire change is needed: Save/Reset/Reboot callbacks and the serial console cover every demo action, and the spec keeps new library APIs out of scope. `scripts/check_demo_schema.py` parses the one-call-per-line C registrations and compares them to the frozen JSON in Python/pytest; CI also compiles the standalone project with PlatformIO.

**Tech Stack:** Arduino-ESP32 2.0.x (espressif32@7.1.2), `esp32async/ESPAsyncWebServer^3.12.0`, NVS, LittleFS, LEDC, `neopixelWrite`, Python 3 stdlib, pytest, PlatformIO.

**Spec:** `docs/superpowers/specs/2026-11-29-demo-example-design.md` (including the 2026-12-03 Demo-group addendum) and `docs/superpowers/specs/2026-12-17-message-row-and-change-dialog-design.md` (authoritative for current client terminology and Demo behavior).

## Global Constraints

- Frozen preview schema: 19 settings fields in 6 groups (`wifi`, `led`, `file`, `owner`, `advanced`, `demo`) plus the `device` status group. Do not change `test_server/demo_schema.json`, `app.js`, `index.html`, or default test-server behavior.
- Schema labels/types/keys must match `demo_schema.json` exactly; keep every `prsl_add_group` / `prsl_add_field` / `prsl_add_field_opts` / `prsl_add_file_field` call on one source line with direct string literals so the drift guard can parse it.
- One file, ~500 lines including comments (trim if past ~600), no classes/generic abstraction; one config block for pins, limits, timings, namespaces, SSID prefix; comments only for non-obvious decisions.
- Real Wi-Fi password is captured in a static buffer, store shows `********`, NVS receives it only on Save, and it never appears in messages/serial/WS.
- AP WPA2 SSID `parasol-demo-XXXX` (last two MAC bytes), per-device 16-hex passphrase grouped `xxxx-xxxx-xxxx-xxxx`, generated first boot and stored in NVS; never gated by log level.
- Safety: reject LED pins 0, 6–11, 12, 15 and outside 0–33; reject inactive-pin edits by discard (`ESP_OK` without writing) plus info message; unchanged values accepted silently.
- File cap 2 KB, `.txt`, idle timeout 15 s, upload writes memory only until Save; ABORT/Reset never touches `/notes.txt`; serial `text` writes it intentionally.
- No `v0.10.0`/`v0.11.0` tag, no `library.json` bump, no rewrite of `CHANGELOG.md` 0.10.0.
- Static showcase and 0.11 presentation/release docs are a later pass; do not add `showcase/` or Pages workflow here.

## Review Focus

- **Secret leakage:** entering a Wi-Fi password, saving, resetting, serial `status`, and `msg` paths must never print/rebroadcast the real key; only `********` or empty.
- **Inactive LED pin discard:** editing the inactive pin must snap back without dirtying the store, while bad pins are rejected on either pin and the stored pin is used after Output switches.
- **Demo one-shot server change:** Save resets `demo.change` before the saved NVS snapshot, changes `owner.email` to `changedN@example.com` only after the snapshot, leaves the server dirty after the HTTP response (deferred loop push), and Reset restores old email + unchecked box.
- **Upload ABORT exactly-once / no flash write:** wrong extension, oversize, cancel, idle timeout, and serial `stop` mid-upload must discard the RAM buffer and leave `/notes.txt` untouched with one ABORT log.
- **Wi-Fi state/retry:** empty SSID Save clears + Idle; short password rejected on apply; missing password warns; join countdown 5→1 then 3 attempts 10 s apart with reason mapping (`password`/`not found`/`timeout`), AP stays reachable, and dropped connections retry.
- **Client save gate compatibility:** after the simulated server change push, a deferred dirty push must arrive after Save's HTTP response so Save stays visible after Apply server; Reset/reload must restore NVS values.

---

## File Structure

- `scripts/check_demo_schema.py` — parse C registrations, map `PRSL_*` to wire types, compare groups/fields against frozen JSON; CLI defaults to repo paths; importable functions for pytest.
- `test_server/test_demo_schema.py` — pytest for real schema parity plus synthetic drift cases.
- `examples/demo/platformio.ini` — standalone classic ESP32 project; `symlink://../..` dev dependency and documented release tarball comment.
- `examples/demo/src/main.cpp` — complete demo firmware.
- `examples/demo/README.md` — user/adaptation guide, observable first-run steps, checkboxes, security caveats.
- `docs/release/0.11-hardware.md` — manual hardware gate checklist from the spec.
- `.github/workflows/ci.yml` — run drift guard and `pio run -d examples/demo`.
- `docs/BACKLOG.md`, `CHANGELOG.md` — status/notes only; no release presentation.

---

### Task 1: Drift guard and Python tests

**Files:**
- Create: `scripts/check_demo_schema.py`
- Create: `test_server/test_demo_schema.py`

**Interfaces:**
- `parse_registrations(source: str) -> dict` returns `{"groups": {id: label}, "fields": [(group, key, type, label), ...]}`; raises `ValueError` on malformed/duplicate/unknown calls.
- `load_schema(path) -> dict` returns combined `{group_id: {"label": label, "fields": {key: (wire_type, label)}}}` for settings + status.
- `compare(schema: dict, registrations: dict) -> list[str]` returns human-readable mismatch strings (empty = pass).
- `main(argv=None) -> int`; CLI exits 0 prints `OK: demo schema matches <n> groups, <m> fields`, exit 1 prints each mismatch.

- [ ] **Step 1: Write failing tests** in `test_server/test_demo_schema.py`:
  - `test_demo_schema_matches_firmware_calls()` runs `parse_registrations(Path("examples/demo/src/main.cpp").read_text())`, loads `demo_schema.json`, asserts `compare(...) == []`.
  - `test_drift_guard_rejects_missing_and_wrong_field()` parses a tiny source string with one group/field, compare against a schema with a missing/different type/label and assert messages mention group/field/type/label.
  - `test_drift_guard_parses_all_call_forms_and_string_escapes()` covers `prsl_add_field_opts`, `prsl_add_file_field`, labels with spaces/punctuation, and comments after call.
  - `test_drift_guard_rejects_malformed_call()` covers a non-literal group/field/type or unknown `PRSL_*`.
- [ ] **Step 2: Run `pytest test_server/test_demo_schema.py -q`** — expect failure (module missing).
- [ ] **Step 3: Implement `scripts/check_demo_schema.py`** with line-based regex `^\s*prsl_add_(group|field|field_opts|file_field)\s*\((.*)\)\s*;\s*(?://.*)?$`, top-level comma splitting respecting quotes/parens, C string unescaping for `\"`, `\\`, `\n`, mapping all 14 `PRSL_*` enums to wire type strings, duplicate detection, group label comparison, and combined settings+status field comparison.
- [ ] **Step 4: Run tests** — synthetic tests pass (real firmware test still fails until Task 2).
- [ ] **Step 5: Commit** `feat: add demo schema drift guard`.

### Task 2: Demo firmware and standalone project

**Files:**
- Create: `examples/demo/platformio.ini`
- Create: `examples/demo/src/main.cpp`

**Interfaces (internal, all static):**
- Config block: `AP_PREFIX "parasol-demo-"`, `NVS_NS "parasol-demo"`, `NVS_KEY_AP "ap_pass"`, `NOTES_PATH "/notes.txt"`, `FILE_MAX 2048`, `DEFAULT_NOTE "Hello from the demo note.\nEdit me and Save."`, LED pins/brightness/color/mode defaults, join/countdown/retry/reboot timings, `STOP_REBOOT_MS 2000`.
- Registration: exact schema groups/labels/types via one-call-per-line literals; `device` status group fields `is_status=true`; option arrays/defaults/attrs/help matching `demo_schema.json` where firmware-side defaults apply (Wi-Fi/mock preview seed values intentionally differ per spec: firmware SSID empty, Wi-Fi Idle).
- Callbacks: `on_wifi_set`, `on_led_set`, `on_contents_set`, `on_misc_set`; string `on_get` helpers via NVS with defaults + mask/note/label special cases; typed defaults loaded before `prsl_init`; `on_save`, `on_reset`, `on_reboot`; upload callback for `.txt` buffer.
- Runtime: `led_apply()` shared by both drivers + blink 500 ms; Wi-Fi loop state machine (boot 1 s settle, Save 5 s countdown messages, 3 attempts/10 s, reason mapping, AP always up); status tick 3 s + immediate state broadcasts; serial parser/commands `help`, `text`, `msg`, `status`, `ap`, `forget`, `scan`, `stop`.
- Demo contract: on Save reset `demo.change` false before snapshot/persist; emit selected `prsl_message(level,text)` while level != none; if change was checked, after snapshot set `owner.email` to `changedN@example.com`, emit info `Simulated a server change to Owner email`, and schedule a deferred loop `prsl_set_dirty(true); prsl_push();` after ~250 ms so Save stays available after the HTTP response; Reset restores NVS snapshot (old email, unchecked box, note, settings) and cancels pending join.
- Serial `stop`: from main loop print reply, call `prsl_stop()`, schedule `esp_restart()` after 2 s, no library calls after stop.

- [ ] **Step 1: Confirm guard fails** `python3 scripts/check_demo_schema.py` (no main.cpp) — expect exit 1.
- [ ] **Step 2: Create `platformio.ini`** (`platform = espressif32@7.1.2`, `board = esp32dev`, `framework = arduino`, `monitor_speed = 115200`, `lib_deps = esp32async/ESPAsyncWebServer@^3.12.0` + `symlink://../..`, comment release tarball alternative).
- [ ] **Step 3: Implement `main.cpp`** with all behaviors above, keeping registrations one-per-line and source near 500 lines; comments explain masking, inactive-pin discard, undo reset, transactional Save/snapshot, upload buffer/ABORT, deferred dirty push.
- [ ] **Step 4: Verify**:
  - `python3 scripts/check_demo_schema.py` → OK (7 groups / 27 fields).
  - `pytest test_server/test_demo_schema.py -q` → PASS.
  - `pio run -d examples/demo` → builds ESP32 firmware.
  - `wc -l examples/demo/src/main.cpp` → around 500, trim duplication if >600.
- [ ] **Step 5: Commit** `feat: add standalone demo firmware example`.

### Task 3: CI build and drift guard

**Files:**
- Modify: `.github/workflows/ci.yml`

- [ ] **Step 1:** Add a Python drift-guard step to `build-and-test` after checkout/venv (stdlib only): `python3 scripts/check_demo_schema.py`.
- [ ] **Step 2:** In `pio-smoke` job, after `pio run -d tests/pio_smoke`, add `pio run -d examples/demo` (same toolchain/cache).
- [ ] **Step 3:** Validate workflow diff (YAML structure) and commit `ci: build demo firmware and guard its schema`.

### Task 4: Documentation and manual hardware gate

**Files:**
- Create: `examples/demo/README.md`
- Create: `docs/release/0.11-hardware.md`
- Modify: `docs/BACKLOG.md`
- Modify: `CHANGELOG.md` (Unreleased only)

- [ ] **Step 1:** Write `examples/demo/README.md` in the spec order: what it is + showcase link, what you need (mono default works on bare devkit; WS2812 optional), before you flash (unauthenticated HTTP, WPA2 AP passphrase on serial/NVS, erase regenerates, plaintext NVS/notes), flash/connect commands and `ap`, first-run walkthrough in order Device → LED → File → Wi-Fi (optional) → Serial → Reset/Reboot with observable results and current dialog terms (same-tab upload applies silently; another tab gets dialog with Apply server/Keep mine), what Save means, checkbox verification list, adapting section (API_REFERENCE link; callbacks; rejections show only `Rejected: <label>`; safe pins; `prsl_stop` only main loop; file commit policy), troubleshooting, security (trusted LAN, reverse proxy/TLS caveat, `examples/secure`, plaintext/NVS residual risks).
- [ ] **Step 2:** Write `docs/release/0.11-hardware.md` containing the spec's full 0.11 hardware checklist as an exact manual gate (boot banner first; AP join; all 14 types/status tick; bad pins; mono/rgb/blink; inactive pin snap-back; wrong password/retry/AP reachability; correct join/countdown/reconnect; password mask/serial/second browser; upload Load/Apply, Keep, Save/Reset/reboot, oversize/abort one ABORT; serial `text`; `forget`; `stop` during upload; Reset/Reboot; range readout), marking Wi-Fi optional where appropriate and noting this environment cannot run hardware.
- [ ] **Step 3:** Update `docs/BACKLOG.md` 0.11 gates: mark demo firmware + preview + drift guard done, leave hardware session, static showcase, stability/distribution/presentation open; update date. Verify the spec's doc corrections (`beginSecure`, textarea status, `prsl_stop` restart note) are already present (commit 245c2d5) and make no redundant changes.
- [ ] **Step 4:** Add concise `CHANGELOG.md` Unreleased bullet for demo firmware/drift guard/hardware checklist without touching `0.10.0` or release presentation.
- [ ] **Step 5:** Commit `docs: document the 0.11 demo firmware and hardware gate`.

### Task 5: Full verification

- [ ] Run `python3 scripts/check_demo_schema.py`.
- [ ] Run `pytest test_server -q` (existing tests unchanged + new schema guard tests).
- [ ] Run `npm test` after stopping any manual demo server on port 8000 (build assets unchanged; confirm no stale asset diff).
- [ ] Run `pio run -d examples/demo` and `pio run -d tests/pio_smoke` if toolchain available.
- [ ] Run `git diff --check` and `git status --short`; confirm frozen schema/client/0.10 files untouched.
- [ ] Report commits, verification evidence, and remaining manual hardware + release/showcase steps.

## Out of Scope

- Static showcase (`showcase/mock.js`, `scripts/build_showcase.py`, Pages workflow, showcase Playwright).
- 0.11 release presentation, version bump/tag, README Try-it presentation, PlatformIO Registry publishing.
- New library APIs (`prsl_add_action`) or wire changes; default test-server schema; existing e2e tests.
- Actual ESP32 flashing/hardware session (manual gate).
