# Focused Wi-Fi Example Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add one small, copyable ESP32 Wi-Fi provisioning example that scans, suggests SSIDs, saves credentials, and joins explicitly, plus a README recipe for a datalist-free split-picker UI.

**Architecture:** `examples/wifi/` is a focused PlatformIO Arduino-ESP32 project using the existing Parasol button/options contracts. It keeps only the Wi-Fi group and two status rows, uses one async scan state machine and one explicit Join attempt, and reuses the demo's pure scan formatter moved to `examples/common/`. There is no second example and no shared Wi-Fi application framework; the datalist-free alternative lives in the README.

**Tech Stack:** C++/Arduino-ESP32, PlatformIO, Parasol APIs, NVS, native Unity/host tests for the pure formatter.

**Spec:** `docs/superpowers/specs/2026-12-20-v0.12-release-design.md`

## Decisions From Design Discussion

- One example, not two: `examples/wifi/` demonstrates the native datalist path.
- The README documents the datalist-free alternative: a scanned-network select, a manual SSID text field, a checkbox selecting which is authoritative, and one `effective_ssid()` helper used by Save and Join.
- The example is a reference for bringing an ESP32 onto Wi-Fi, not a second demo: no LED, file, owner, Advanced, Demo, serial console, auto-join checkbox, Reset/Reboot callbacks, or automatic join retries.
- Keep only the two status rows needed to see the result: `Wi-Fi` and `Home IP`.
- One Join attempt; failure restores the buttons and asks the user to press Join again.
- Generated per-device management AP passphrase in NVS, matching the demo's approach; no auth gate.

## Global Constraints

- Keep the management AP available while scanning and joining (`WIFI_AP_STA`); a join may briefly move the AP channel.
- The UI group order is `ssid`, `scan`, `password`, `join`. Status rows are `wifi`, `home_ip`.
- Button copy matches the demo:
  - `scan`: label `Scan`, secondary, help `Find nearby 2.4 GHz networks`; disabled help `Scanning…` then `Try again in N s`.
  - `join`: label `Join`, primary, help `Connect using the SSID and password above`; disabled help `Joining…`.
- Scan/Join are mutually exclusive and enforced by firmware state, not only disabled buttons.
- Every completed scan sends an explicit `type:"options"` update for `wifi.ssid` before the `Found N networks` / `No networks found` message, even when unchanged. Empty SSIDs are skipped, duplicate SSIDs keep the strongest RSSI, and results are bounded and sorted strongest first.
- Scan uses `WiFi.scanNetworks(true)` + `WiFi.scanComplete()` in `loop()` and `WiFi.scanDelete()`. No blocking scan in a callback or `loop()`.
- `prsl_set_field_options()` copies strings synchronously; clear/release scan working buffers after the call.
- Save persists SSID/password to NVS and never starts a connection. Join uses current applied SSID/password, saved or not, and never saves or clears dirty.
- Passwords are validated to 8–63 characters, captured in RAM, masked in the UI, and never logged or rebroadcast.
- No `app.js`/`app.min.js` changes. No reference/skill/packaging edits in this plan.
- Authentication failures use status `Failed: authentication` with warning `Wi-Fi failed: authentication — check the password`; not-found is `Failed: not found`; timeout is `Failed: timeout`.

## Review Focus

- After a failed Join and cleared SSID, a second scan must replace the suggestions before the completion message.
- Save alone must never join; Join must work with unsaved applied credentials.
- Scan and Join must reject duplicates on the device and restore the correct button helper after success/failure.
- The datalist-free README recipe must keep saving and joining single-sourced through `effective_ssid()` without changing the shared scan/join state machine.
- The focused example must compile on both ESP32 targets without pulling in demo-only code.

---

### Task 1: Move the shared scan formatter to `examples/common/`

**Files:**
- Move: `examples/demo/src/scan_options.h` → `examples/common/scan_options.h`
- Modify: `examples/demo/platformio.ini`
- Modify: `tests/native/run.sh`

**Interfaces:**
- Keep the exact header/API:
  - `DemoScanInput`, `DemoScanOption`
  - `int demo_build_scan_options(const DemoScanInput *in, int in_count, DemoScanOption *out, int max_out)`
- Demo and the new example both add `-I$PROJECT_DIR/../common` (or the verified PlatformIO equivalent) to their build flags.
- `tests/native/run.sh` adds `-I"$ROOT/examples/common"` for `test_demo_scan_options.cpp`.

- [ ] **Step 1: Move the header and update include paths.** Update `examples/demo/platformio.ini` and `tests/native/run.sh`; keep `#include "scan_options.h"` in both consumers.

- [ ] **Step 2: Verify the demo and native tests still build.**

Run:
```bash
npm run test:native
pio run -d examples/demo
```
Expected: PASS; demo still links both ESP32 targets and the formatter test still passes.

- [ ] **Step 3: Commit.**

```bash
git add examples/common/scan_options.h examples/demo/src/scan_options.h \
  examples/demo/platformio.ini tests/native/run.sh
git commit -m "refactor: share demo scan option formatter"
```

---

### Task 2: Add the focused Wi-Fi example

**Files:**
- Create: `examples/wifi/platformio.ini`
- Create: `examples/wifi/src/main.cpp`
- Create: `examples/wifi/README.md`

**Interfaces:**
- PlatformIO environments mirror `examples/demo`: required `esp32dev`, optional `esp32s3`; link Parasol via `symlink://../..`; use C++20/gnu++2a.
- `examples/wifi/src/main.cpp` registers:
  - `prsl_add_group("wifi", "Wi-Fi")`
  - `ssid` text field `"SSID"` with empty initial value, empty `options`, maxlength 32, placeholder `MyNetwork`, help `Network name (1–32 characters)`
  - `scan` button with the shared scan copy
  - `password` password field with maxlength 64, help `8–63 characters; applied on blur and never shown again`
  - `join` button with the shared join copy
  - `prsl_add_group("status", "Status")` with status fields `wifi` `"Wi-Fi"` and `home_ip` `"Home IP"`, initial `Idle` / `—`.
- Constants: NVS namespace `parasol-wifi`, AP prefix `parasol-wifi-`, scan start delay `100 ms`, scan cooldown `3000 ms`, join start delay `250 ms`, join timeout `10000 ms`.
- Setup creates the per-device management AP (`parasol-wifi-XXXX`, generated `xxxx-xxxx-xxxx-xxxx` passphrase in NVS), prints a boot banner with AP SSID/pass/IP, loads saved SSID/password, registers fields/buttons, initializes Parasol with only `on_save` (pass `NULL` for Reset/Reboot), starts the server, and sets initial status.
- Firmware helpers:
  - `get_ssid()` reads NVS default `""`; `get_password()` returns the mask only when a secret exists.
  - `on_wifi_set()` validates SSID/password; empty/mask password keeps the saved secret; valid password captures `g_pass`, sets `g_pass_set`/`g_pass_pending`, stores the mask, and marks dirty only on change.
  - `on_save()` persists SSID/password in NVS; Save never joins. Empty SSID clears persisted credentials, cancels join/scan, disconnects STA, clears the password/status and reports `Wi-Fi cleared`. Nonempty Save reports `Saved Wi-Fi credentials`.
  - `on_scan_press()` / `on_join_press()` validate state and set flags; they never block or call `WiFi.begin()` directly.
  - `refresh_wifi_buttons()` derives both buttons' enabled/help state from scan state and join state.
  - `scan_loop()` owns the async scan, options publication, exact completion/empty/failure messages, 3-second cooldown, and immediate scratch cleanup.
  - `wifi_loop()` owns the single join attempt: after the 250 ms settle delay, call `WiFi.begin()` once, poll `WiFi.status()`/disconnect reason until connected or 10 s timeout, then update status, message, and buttons. Map auth/handshake reasons to `Failed: authentication`, missing AP to `Failed: not found`, and timeout to `Failed: timeout`. On success set `Connected`, the actual Home IP, and message `Connected to <ssid>`. On failure restore Join and Scan for retry.
  - If an established connection drops, update status to `Idle`/`—` and restore buttons; no automatic reconnect in this focused example.
  - `loop()` services scan and Wi-Fi state and yields with a short delay. No serial command console.
- README covers:
  - what the example demonstrates and what it intentionally omits;
  - AP credentials, boot banner, `http://192.168.4.1/`;
  - Scan/manual entry, Save vs Join, failure copy, AP may briefly change channel, password masking, NVS/plain HTTP security caveat;
  - “Alternative without datalist” recipe: replace the SSID datalist with a scanned-network `select` field, a manual SSID text field, and a checkbox; Scan updates the select's options (including a `Choose network` placeholder); Save and Join use one `effective_ssid()` helper that returns the selected network or the manual input based on the checkbox. Keep password, scan/join state, and button state unchanged. Include a short code sketch showing registrations and `effective_ssid()`; note that the recipe is not a second compiled example.
  - A short optional note for adding boot auto-join of saved credentials after `prsl_start()` if desired, without adding it to the core example.

- [ ] **Step 1: Create the PlatformIO project and minimal compile path.** Add `platformio.ini` with both environments and `-I$PROJECT_DIR/../common`; add a minimal `main.cpp` that includes `prsl.h`/`scan_options.h` and compiles.

- [ ] **Step 2: Implement the schema, NVS/AP setup, scan, Save, and single-attempt Join.** Keep registration calls one per line and all XSS/secret/help copy exact as listed above. Use `examples/demo/src/main.cpp` as the behavioral reference for AP setup, NVS helpers, scan state machine, and failure-reason mapping, removing demo-only features.

- [ ] **Step 3: Write the README and datalist-free recipe.**

- [ ] **Step 4: Compile both targets and verify the shared paths.**

Run:
```bash
pio run -d examples/wifi
pio run -d examples/demo
npm run test:native
python3 scripts/check_demo_schema.py
```
Expected: PASS; no changes to `app.js`/`app.min.js`.

- [ ] **Step 5: Commit.**

```bash
git add examples/wifi/platformio.ini examples/wifi/src/main.cpp examples/wifi/README.md
git commit -m "feat: add focused Wi-Fi setup example"
```

---

### Task 3: Final verification and handoff

**Files:**
- No planned source changes; fix only regressions with focused checks.

- [ ] **Step 1: Run the relevant verification set.**

```bash
npm run test:native
npm run test:unit
npm run build
python3 -m pytest -q test_server
pio run -d examples/wifi
pio run -d examples/demo
pio run -d tests/pio_smoke
python3 scripts/check_demo_schema.py
```
Expected: all pass; `app.js`/`app.min.js` unchanged (gzip baseline 9841 bytes).

- [ ] **Step 2: Confirm the focused example has no demo-only fields or callbacks.** Check `examples/wifi/src/main.cpp` registers only the Wi-Fi group and the two status rows, and passes `NULL` for Reset/Reboot.

- [ ] **Step 3: Hand off for review.** Report the files, compile results, and the intentional omissions (auto-join, retries, Reset/Reboot, serial console). Do not modify reference docs, skill, packaging, or the hardware gate here.
