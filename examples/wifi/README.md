# Parasol Wi-Fi setup example

The smallest complete Parasol example for putting an ESP32 on a Wi-Fi network:

- keeps a management AP available;
- scans on request and offers nearby SSIDs in an accessible suggestion list;
- keeps manual SSID entry for hidden networks;
- separates **Save** (persist credentials only) from **Join** (connect with the
  current applied credentials, saved or not).

It deliberately leaves out LED control, files, the serial command console,
Reset/Reboot callbacks, automatic retries, and boot auto-join so the Wi-Fi
recipe stays easy to copy.

## Build and flash

```bash
cd examples/wifi
pio run -t upload
pio device monitor -b 115200
```

`platformio.ini` links this checkout for development. Replace the
`symlink://../..` dependency with a Parasol release tarball when copying the
example into a real project. Also copy `examples/common/scan_options.h` next to
`src/main.cpp` and remove `-I$PROJECT_DIR/../common` from `build_flags` (or keep
the shared path). `esp32dev` is the required target; `esp32s3` is also provided.

The first serial output is the boot banner with the management AP SSID
(`parasol-wifi-XXXX`), its generated per-device passphrase, and `192.168.4.1`.
Join that AP and open <http://192.168.4.1/>.

## Using it

- **Scan** asks the ESP32 for nearby 2.4 GHz networks and fills the SSID
  suggestions. The button shows `Scanning…`, then `Try again in 3 s` through
  `1 s`; Join is disabled during the scan and cooldown. The suggestion list
  filters as you type, supports keyboard and touch selection, and works in all
  major browsers. Manual SSID entry always works for hidden networks.
- **Password** is write-only (8–63 characters). A stored password shows eight
  bullets (`••••••••`) and a **Clear** button; type a new password to replace
  it, or press **Clear** to remove it. Empty or omitted password input keeps the
  current secret. Clear applies immediately and Save commits the removal to
  NVS. The real secret is kept in the Parasol store and RAM/NVS, never sent
  back to the browser, logged, or echoed on serial.
- **Save** writes the SSID and password (or erases a cleared password) in NVS.
  It does not start a connection.
- **Join** uses the current applied SSID and password, whether or not they were
  saved, and starts one connection attempt. The button shows `Joining…` and Scan
  is disabled while joining. Press Join again after a failure.
- Successful connections show `Connected` and the Home IP. Failures show
  `Failed: authentication`, `Failed: not found`, or `Failed: timeout`, plus a
  warning message. Authentication means the ESP32's auth/handshake attempt
  failed; that is usually, but not always, a wrong password.
- Scanning with no results clears the suggestions and reports
  `No networks found`; a failed scan reports `Scan failed` and keeps the old
  suggestions. Every completed scan sends the options update before its
  completion message, even when the list is unchanged.
- Saving an empty SSID clears saved credentials and disconnects the station.

The management AP stays available throughout. A join may briefly move the AP to
the station's channel, so the browser page can drop and reconnect.

## Security

The UI is unauthenticated on the management AP and on any reachable LAN. HTTP,
NVS, and the credentials are plaintext. Use a trusted network or a TLS
terminating proxy; physical access to flash reveals the stored secrets. See
[`../secure`](../secure/README.md) for an application-level shared-password
gate.

**Verification:** serial output and logs must never contain the Wi-Fi password.
This example has no serial command console or password echo path; keep that
property when adapting it.

## Optional boot auto-join

This example intentionally makes Join explicit. If your device should reconnect
to saved credentials at boot, after `prsl_start()` check that a saved SSID and
password exist and start the same join path used by `on_join_press()`. The AP
stays available if that attempt fails.
