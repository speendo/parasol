# v0.12 Wi-Fi Hardware Verification Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Verify the focused Wi-Fi example and the demo Wi-Fi Scan/Join additions on the attached ESP32-S3, then record the result for the v0.12 hardware gate.

**Architecture:** The container can flash and read serial from `/dev/ttyACM0` but cannot join the ESP32's AP (only `eth0`/`lo`). The assistant handles build, flash, serial capture, and code fixes; the human handles AP/browser interaction from the host and reports observations. No new product features are added here.

**Tech Stack:** PlatformIO ESP32-S3, Arduino-ESP32, Parasol, browser UI.

**Spec:** `docs/superpowers/specs/2026-12-20-v0.12-release-design.md`

## Global Constraints

- Use the attached ESP32-S3 (`/dev/ttyACM0`, USB JTAG/serial).
- Do not change `app.js`/`app.min.js` unless a hardware failure proves a client bug.
- Fix any firmware/hardware failure with a focused change and re-run the relevant automated checks before reflashing.
- Record actual results, not assumed results; leave unchecked items unchecked.

## Review Focus

- Concurrent management AP and async scan remain usable during and after scan.
- Manual SSID fallback works when Scan fails/returns nothing or when the SSID is hidden.
- Save persists only; Join uses current applied credentials, including unsaved ones.
- Duplicate Scan/Join are refused by firmware, cooldown/disabled help is visible, and buttons restore after success/failure.
- Password masking and serial logs never expose the real secret.

---

### Task 1: Flash and boot-check the focused Wi-Fi example

**Files:**
- Build: `examples/wifi/`
- Record later: `docs/release/0.12-hardware.md`

- [ ] **Step 1: Build the ESP32-S3 target.**

```bash
pio run -d examples/wifi -e esp32s3
```
Expected: SUCCESS; record RAM/Flash lines.

- [ ] **Step 2: Flash `/dev/ttyACM0`.**

```bash
pio run -d examples/wifi -e esp32s3 -t upload --upload-port /dev/ttyACM0
```
Expected: upload succeeds.

- [ ] **Step 3: Capture the boot banner.**

```bash
timeout 12 pio device monitor -p /dev/ttyACM0 -b 115200
```
Expected: banner shows `parasol-wifi-XXXX`, generated AP passphrase, `AP IP 192.168.4.1`, and `STA IP: not connected`.

- [ ] **Step 4: Hand the AP credentials to the human for browser checks.**

### Task 2: Focused Wi-Fi example page checks (human + assistant)

- [ ] **Step 1: Join the ESP AP from the host and open `http://192.168.4.1/`.**
- [ ] **Step 2: Confirm only Wi-Fi and Status groups render; SSID/password start empty; Scan/Join buttons and helpers match.**
- [ ] **Step 3: Scan; confirm suggestions populate, Scan shows `Scanning…` then cooldown help, and Join is disabled during scan/cooldown.**
- [ ] **Step 4: Start a second scan after cooldown; confirm the suggestion list refreshes and the AP/page remains reachable.**
- [ ] **Step 5: Manual hidden/unknown SSID entry works; manual entry is not blocked by scan results.**
- [ ] **Step 6: Save with SSID + password; confirm Save persists only and Wi-Fi stays `Idle`/`—` until Join.**
- [ ] **Step 7: Join with unsaved credentials; confirm Joining help, disabled Scan, then Connected + Home IP or the appropriate failure message.**
- [ ] **Step 8: Wrong password on `Neighbours Wi-Fi` or a test SSID; confirm status `Failed: authentication` and warning `Wi-Fi failed: authentication — check the password`; AP stays reachable.**
- [ ] **Step 9: Clearing SSID + Save returns to `Idle`/`—` and clears password/options; password shows `********` after apply and serial never shows the real secret.**
- [ ] **Step 10: Reboot the board once; confirm saved SSID/password reload and the example starts Idle (no automatic join).**

### Task 3: Demo firmware Scan/Join parity on ESP32-S3

- [ ] **Step 1: Flash `examples/demo` `esp32s3` to `/dev/ttyACM0` and capture the boot banner.**
- [ ] **Step 2: From the host browser, verify the demo Wi-Fi group order `ssid, scan, password, join, auto_join`, same button copy/helpers, Scan cooldown, repeated scan refresh, Save-without-Join, unsaved Join, failed Join status/message, Reset/Reboot cancellation, and second-tab busy rejection.**
- [ ] **Step 3: Verify existing demo regressions touched by the shared formatter/header move: boot, LED, file upload, status rows, and password masking.**
- [ ] **Step 4: If any check fails, fix with focused tests, rerun relevant automated checks, reflash, and retest.**

### Task 4: Record the hardware gate result

**Files:**
- Create: `docs/release/0.12-hardware.md`

- [ ] **Step 1: Write the actual checklist results, board/build details, firmware RAM/Flash sizes, and any waivers or follow-ups.**
- [ ] **Step 2: Commit the record.**

```bash
git add docs/release/0.12-hardware.md
git commit -m "docs: record v0.12 Wi-Fi hardware gate"
```
