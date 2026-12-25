# Parasol demo

A complete classic-ESP32 example that is about the ESP32 itself: it joins a
Wi-Fi network, drives a mono PWM or RGB WS2812 LED, stores a text note in
LittleFS, and shows live device status in the Parasol settings UI. It is a
starting point to adapt, not a product, and it has no login. Prefer to look
before flashing? The live [static browser showcase](https://speendo.github.io/parasol/demo/)
uses the real UI with an in-browser mock backend; it cannot show the AP or
serial console.

## What you need

- A classic ESP32 DevKit, a USB **data** cable, and PlatformIO.
- The onboard mono LED on GPIO2 (or an LED + 220 Ω resistor on a safe pin).
- Optionally, a WS2812 pixel (default data pin 4) to see the RGB output.
- A phone or laptop; optionally a 2.4 GHz WPA2 network. LED and file work
  without any home network.

## Before you flash

- The UI is unauthenticated on the management AP and on your LAN. Anyone on
  the AP (or a reachable LAN) can change settings.
- The management AP is WPA2 with a random per-device passphrase. It is printed
  on serial and stored in NVS. If you erase flash or NVS, the passphrase is
  regenerated: forget the old `parasol-demo-*` network on your device.
- Wi-Fi credentials, settings, and `/notes.txt` are stored in plaintext in NVS
  and LittleFS; HTTP is plaintext too. Physical access to flash reveals the
  stored secrets. Use a trusted LAN or a TLS-terminating reverse proxy; see
  [Security](#security).

## Flash and connect

```bash
cd examples/demo
pio run -t upload
pio device monitor -b 115200
```

`platformio.ini` links this checkout for development. For a tagged release,
replace the `symlink://../..` dependency with the tarball URL shown in the file.

The required target is `env:esp32dev` (classic ESP32 DevKit). There is also an
optional `env:esp32s3` for an ESP32-S3 DevKitC-1 N16R8 (16 MB flash, 8 MB
PSRAM, USB-Serial/JTAG) with an onboard RGB LED:

```bash
pio run -e esp32s3 -t upload
pio device monitor -b 115200
```

The S3 environment sets the default RGB pin to GPIO48 (some boards wire the
onboard pixel to GPIO38; change the RGB pin field if it stays dark), allows pin
inputs up to GPIO48, and applies ESP32-S3 pin-safety rules. The classic target
keeps the frozen schema max of 33. The 0.11 hardware gate was satisfied on the
ESP32-S3 environment; classic ESP32 differs only in board-specific pin-safety
rules.

The first serial output is the boot banner: chip, MAC, AP SSID
(`parasol-demo-XXXX`, where XXXX is the last two MAC bytes) and passphrase,
plus the AP address `192.168.4.1`. Join that WPA2 network, open
<http://192.168.4.1/>, and keep the serial monitor open for the console. Type
`ap` at any time to reprint the SSID and passphrase.

## First run

Work through LED → File → Wi-Fi so everything succeeds even without a home
network.

- **Device:** the status rows tick every 3 seconds (uptime, free heap, Home IP,
  Wi-Fi, RSSI). Chip, MAC, and AP IP are set once at boot; RSSI is `0` when not
  joined.
- **LED:** Mono output on GPIO2 is the default. Change Brightness, Mode
  (Solid/Blink), and Enabled to see them take effect live; Save, then Reboot,
  and confirm they persist. With a WS2812 on GPIO4, switch Output to RGB and try
  Color, brightness, and blink. Changing the active RGB pin moves the pixel and
  stops the old pin; switching back stops the pixel and restarts PWM. Editing
  the inactive pin snaps back with an info message and keeps the stored pin;
  switching Output then uses that stored pin. Pins 0, 6–11, 12, 15, and anything
  outside 0–33 are rejected.
- **File:** upload a `.txt` file up to 2 KB. On the same tab the textarea
  updates and Save stays available (another open tab gets the server-change
  dialog: Apply server loads the upload, Keep mine discards it). Edit the
  textarea and Save to write `/notes.txt`; Reset undoes the edit; Reboot
  persists it. Wrong extensions and oversize files are rejected; cancelling,
  timing out, or aborting an upload discards the RAM buffer and leaves
  `/notes.txt` untouched (one `Upload ABORT` on serial).
- **Wi-Fi (optional):** enter a 2.4 GHz SSID and a WPA2 password (8–63
  characters), or press **Scan** to fill the SSID suggestions from nearby
  networks; manual entry remains available for hidden networks. The password
  field is write-only: a stored password shows eight bullets (`••••••••`) and a
  **Clear** button; type a new password to replace it, or press **Clear** to
  remove it. Empty or omitted password input keeps the current secret; Clear
  applies immediately and Save commits the removal to NVS. The real secret is
  kept in the Parasol store and RAM/NVS, never sent back to the browser, logged,
  or echoed on serial. Scan shows `Scanning…`, then `Try again in 3 s` through
  `1 s`, disabling Join during the scan and cooldown. **Save** persists the
  credentials only. **Join** uses the current applied SSID/password whether or
  not they were saved, shows `Joining…`, and counts down 5…1 seconds; `loop()`
  then joins. The page may briefly drop when the AP follows the STA channel and
  reconnects automatically. On success Wi-Fi says Connected and Home IP
  appears. An authentication failure (commonly a wrong password) retries three
  times, 10 seconds apart, then shows `Failed: authentication` and a
  `Wi-Fi failed: authentication — check the password` warning while the
  management AP stays reachable. A scan with no results clears the
  suggestions and reports `No networks found`; a failed scan reports
  `Scan failed` and keeps the previous suggestions. Saving an empty SSID cancels
  active Wi-Fi work, clears the network and suggestions, and returns to Idle;
  `forget` on serial does the same. The SSID suggestions use Parasol's built-in
  accessible suggestion list, so they work in all major browsers; manual entry
  remains available.
- **Serial:** `help`, `text <line>` (writes `/notes.txt`, pushes the new value;
  apply it in the dialog), `msg <info|warning|error> <text>`, `status` (settings
  and status values, including Owner fields; the Wi-Fi password is shown only
  as `set`/`unset`, never its value), `ap`, `forget`,
  `scan` (uses the same asynchronous scan state; prints `Scan busy` if Wi-Fi
  work is active; the AP may blip), and `stop` (test hook: calls `prsl_stop()`,
  aborts an upload once, then reboots after 2 seconds).
- **Demo:** choose a Message level and text; Save emits that message (leave the
  level selected to keep it on each Save; choose None to stop). Check Simulate
  server change to test the dialog: Save resets the checkbox before the saved
  snapshot, then changes Owner email to `changedN@example.com`, emits an info
  message, and pushes. Apply server, and Save remains available for another
  `changedN` value; Reset restores the old email and unchecked box, and the next
  normal Save is clean.
- **Reset and Reboot:** Reset discards unsaved changes (not a factory reset),
  reloads NVS and `/notes.txt`, and emits `Changes discarded — Reset is not a
  factory reset`. Reboot restarts the device and the page reconnects
  automatically.

## What Save means

Field edits apply live on blur/change (a password replacement or Clear updates
the write-only store, but is not persisted until Save). Save persists settings
to NVS and writes `/notes.txt` to LittleFS, then clears the dirty flag; Save
alone never starts a Wi-Fi join.
Join starts a connection with the current applied SSID/password, saved or not,
and does not save or clear dirty state. An applied value is lost on reboot if
not saved. If the server changes a field, the browser opens the `Field | Yours |
Server` dialog; Save waits until you choose **Apply server** or **Keep mine**.
A same-tab upload applies silently when the form is untouched; other tabs still
get the dialog.

## Verification checklist

Tick these on real hardware (Wi-Fi items are optional); the full release gate
is [`docs/release/0.11-hardware.md`](../../docs/release/0.11-hardware.md).

- [ ] Boot banner is first: chip, MAC, AP SSID/passphrase, IPs.
- [ ] Join the AP with the printed passphrase; `http://192.168.4.1/` opens.
- [ ] Every section renders; all 14 field types appear; status rows tick.
- [ ] Bad pin (0, 7, 12, 15, 40) is rejected on either pin; GPIO2 drives the
      onboard mono LED; brightness/mode/enabled work and blink is visible.
- [ ] RGB output works on GPIO4; switching back stops the pixel and restarts
      PWM; inactive-pin edit snaps back with an info message and unchanged pin.
- [ ] (Wi-Fi) Scan fills SSID suggestions, then shows the 3 s cooldown; Save
      does not join; Join with unsaved credentials counts down and joins; Home
      IP appears; page reconnects without a stale connection error.
- [ ] (Wi-Fi) Authentication failure ends in `Failed: authentication` plus
      warning; AP stays reachable. Reset/reboot and an empty-SSID Save cancel scan/join and restore
      the buttons and suggestions.
- [ ] Password shows eight bullets after set and a Clear button; typing
      replaces it and Clear removes it. Serial output (`status`, logs) never
      contains the Wi-Fi password, and a second browser sees only the set
      state; Clear + Save stays cleared after Reset and Reboot.
- [ ] Upload `.txt`: same-tab applies silently and Save stays available; another
      tab gets the dialog; Apply server loads, Keep mine discards; Save writes,
      Reset undoes, Reboot persists.
- [ ] Oversize/abort upload: oversize rejected; an aborted upload logs one
      `Upload ABORT` and leaves `/notes.txt` untouched.
- [ ] `text` pushes the note and opens the dialog with a message saying so.
- [ ] Demo warning fires on Save; the simulated server change dialog shows
      Email and the unchecked Simulate server change row; Reset restores old
      email and unchecked box.
- [ ] `forget` returns to AP-only; `stop` during an upload aborts once and
      reboots after 2 seconds; Reset/reload/reboot preserve saved values; range
      readout matches the thumb after load and Reset.

## Adapting it

`src/main.cpp` puts the Parasol-facing code first so it is easy to see how the
library is wired: field registration (the schema map) comes first, followed by
field getters/setters, upload and Save/Reset/Reboot callbacks. Demo-specific
internals (storage helpers, LED, Wi-Fi, status rows, serial console) follow
below, with `setup()`/`loop()` at the end. Each field's options sit directly
above its registration call, using named designated initializers (`platformio.ini`
selects `-std=gnu++2a` for this example), and each section starts with a
commented header explaining its role.

- Register every group and field **before** `prsl_init()`; one registration
  call per line keeps `scripts/check_demo_schema.py` able to guard the schema.
- The demo code is project-specific, not a Parasol requirement. The callback
  heads Parasol expects are: `const char *get_x(void)` for `on_get`;
  `esp_err_t set_x(const char *group, const char *key, const prsl_val_t *v)`
  for `on_set`; `esp_err_t upload_x(prsl_upload_t *u)` for file fields; and
  `esp_err_t save(void)` / `reset(void)` / `reboot(void)` for lifecycle
  callbacks. Comments at the start of Parts 2–5 in `src/main.cpp` spell out the
  contracts.
- Status fields use `is_status = true` and `prsl_broadcast_status()`; status
  payloads should stay small and contain no files or owner data.
- `on_get` callbacks return strings, so number/bool fields are loaded with
  `prsl_set_int()`/`prsl_set_bool()` before `prsl_init()`; fields without an
  `on_get` keep those typed values.
- `on_set` validates, accepts/discards via `prsl_set_*`, and calls
  `prsl_set_dirty(true)` only when the value changed. A rejected `on_set`
  surfaces in the browser only as `Rejected: <label>`, so log the reason on
  serial; discarding (returning `ESP_OK` without writing) snaps the widget back
  while letting a Save continue.
- `on_save` reads `prsl_get*` values, persists them, and returns an error to
  keep dirty; `on_reset` reloads the persisted values into the store.
- Do not block in callbacks (they run in the AsyncTCP task). Call `prsl_stop()`
  only from the main loop, as the serial `stop` hook does.
- File fields commit on Save here: uploads live in a 2 KB RAM buffer until Save;
  `ABORT` cleans the buffer without touching flash. The library guarantees
  exactly one `ABORT` for every upload that reached `META`; write cleanup there.
- GPIO safety checks belong in firmware, not just help text: keep SPI-flash pins
  6–11 and boot-strapping pins 0/12/15 rejected, and validate the active pin on
  every apply.
- Timing and pin defaults live in the configuration block at the top of
  `src/main.cpp`. For the full callback/storage contract see
  [`API_REFERENCE.md`](../../API_REFERENCE.md).

## Troubleshooting

- **Can't join the management AP:** erase flash changed the passphrase; forget
  the old `parasol-demo-*` network, retry, or type `ap` on serial.
- **Page loads but there is no Save:** Save appears only when the device is
  dirty (or `always_show_save` is configured) and the form is valid; change a
  field and check browser validation.
- **STA join fails:** use a 2.4 GHz WPA2 network, retype the password, check
  `status`/the Wi-Fi row for `Failed: authentication/not found/timeout`, and try
  `scan`. Three attempts run 10 seconds apart; press Join again or reboot to
  retry. The AP remains available throughout.
- **LED is dark:** check Output selects the mode you wired, pin 2 (mono) or pin
  4 (RGB), Brightness > 0, Enabled on, and the LED polarity/resistor.
- **No serial port:** install the USB-serial driver if needed, use a data cable,
  and monitor at 115200 baud.
- **"Cannot connect":** wait for the reconnect, click Retry, or reload; after a
  reboot the page reconnects automatically once.
- **Reboot page goes stale:** the page reconnects after about 8 seconds; reload
  if needed.

## Security

Layer 1: the management AP uses WPA2 with a random per-device passphrase, so
radio-range outsiders cannot join the AP or read its traffic. Layer 2: the real
Wi-Fi password crosses the wire once on set/clear, is held in a static buffer
and the write-only Parasol store, shown as bullets with a Clear control rather
than read back, written or erased in NVS only on Save, and never logged or
echoed on serial.

Residual risks: HTTP is plaintext (a LAN peer who knows the home WPA2 key or an
on-path attacker can read the one password submission), TLS is not available on
this ESPAsyncWebServer/AsyncTCP stack, and NVS/LittleFS are unencrypted. Owner
and Manifest URL are stored and echoed only. For an application-level shared
password gate see [`../secure`](../secure/README.md); neither example is safe to
expose directly to the internet.
