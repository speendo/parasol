# Parasol Wi-Fi setup example

The smallest complete Parasol example for putting an ESP32 on a Wi-Fi network:

- keeps a management AP available;
- scans on request and offers nearby SSIDs as native datalist suggestions;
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
example into a real project. `esp32dev` is the required target; `esp32s3` is
also provided.

The first serial output is the boot banner with the management AP SSID
(`parasol-wifi-XXXX`), its generated per-device passphrase, and `192.168.4.1`.
Join that AP and open <http://192.168.4.1/>.

## Using it

- **Scan** asks the ESP32 for nearby 2.4 GHz networks and fills the SSID
  suggestions. The button shows `Scanning…`, then `Try again in 3 s` through
  `1 s`; Join is disabled during the scan and cooldown. Manual SSID entry always
  works.
- **Save** writes the SSID and password to NVS. It does not start a connection.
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
  After apply, the password field shows `********`; the real value is kept only
  in RAM/NVS and is never logged or rebroadcast.

The management AP stays available throughout. A join may briefly move the AP to
the station's channel, so the browser page can drop and reconnect.

## Security

The UI is unauthenticated on the management AP and on any reachable LAN. HTTP,
NVS, and the credentials are plaintext. Use a trusted network or a TLS
terminating proxy; physical access to flash reveals the stored secrets. See
[`../secure`](../secure/README.md) for an application-level shared-password
gate.

## Known datalist limitation

The SSID suggestions use the browser-native `<datalist>`. Firefox can show an
empty or stale suggestion popup after clearing the field or after a dynamic
options update. The field value and the Parasol options update are still
correct. Type the SSID directly or leave and re-enter the field if the popup
looks stale.

## Alternative without datalist

If you want an explicit picker instead of native datalist suggestions, keep the
same Save/Join/scan behavior and change only the SSID controls:

1. Register a `select` for scanned networks (for example `wifi.picked`), with
   initial options `{{"", "Choose network"}}`.
2. Register a manual SSID `text` field (for example `wifi.manual_ssid`) and a
   checkbox `wifi.manual` meaning “use the manual SSID”.
3. In `scan_finish()`, call `prsl_set_field_options("wifi", "picked", opts, n)`
   instead of updating `wifi.ssid`; put `{"", "Choose network"}` first in the
   options list.
4. Route Save and Join through one helper:

```cpp
static const char *effective_ssid(void) {
    bool manual = false;
    prsl_get_bool("wifi.manual", &manual);
    return manual ? prsl_get("wifi.manual_ssid") : prsl_get("wifi.picked");
}
```

Use `effective_ssid()` in `on_save()` and `on_join_press()` instead of reading
`prsl_get("wifi.ssid")`. Keep the password field, scan/join state machine,
button states, and cooldown unchanged. The extra controls are UI drafts; Save
persists only the effective SSID and password. This is a recipe, not a second
maintained example.

## Optional boot auto-join

This example intentionally makes Join explicit. If your device should reconnect
to saved credentials at boot, after `prsl_start()` check that a saved SSID and
password exist and start the same join path used by `on_join_press()`. The AP
stays available if that attempt fails.
