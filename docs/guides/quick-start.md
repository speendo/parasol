# Quick Start: Your First Parasol Sketch

This guide walks through
[`examples/basic/main.c`](../../examples/basic/main.c), the smallest complete
Parasol application. The example is the runnable source of truth; this guide
explains the pieces so you can copy them into your own firmware.

> Stability policy: see [Stability](../../README.md#stability) in the README.

## Table of Contents

- [Prerequisites](#prerequisites)
- [Read the example](#read-the-example)
- [Step 1: Set up the server and headers](#step-1-set-up-the-server-and-headers)
- [Step 2: Load and validate values](#step-2-load-and-validate-values)
- [Step 3: Register groups and fields](#step-3-register-groups-and-fields)
- [Step 4: Save and optionally reset](#step-4-save-and-optionally-reset)
- [Step 5: Initialize and start Parasol](#step-5-initialize-and-start-parasol)
- [Step 6: Update status in the loop](#step-6-update-status-in-the-loop)
- [Next steps](#next-steps)

---

## Prerequisites

- An ESP32 Arduino or ESP-IDF project using the maintained
  `esp32async/ESPAsyncWebServer` fork (or the equivalent ESP-IDF setup).
- `#include "prsl.h"` available from the installed Parasol library.
- An initialized web server, normally `AsyncWebServer server(80);`.
- NVS initialized if you use the example's persistence callbacks.

The exact dependency and asset setup is in the
[README](../../README.md). The complete C API is in
[`API_REFERENCE.md`](../../API_REFERENCE.md).

---

## Read the example

Open [`examples/basic/main.c`](../../examples/basic/main.c) alongside this
guide. It registers a Wi-Fi group and a System status group, persists values
to NVS, and updates uptime every three seconds. The sections below explain why
each part is there; copy the full file when you want the complete sketch.

---

## Step 1: Set up the server and headers

The example includes the Parasol header, the async web server, and the platform
headers its callbacks use:

```c
#include "prsl.h"
#include "ESPAsyncWebServer.h"
#include "WiFi.h"
#include "nvs_flash.h"
#include <stdio.h>
#include <string.h>
```

A UI-only sketch needs only the first two headers. Create the server once,
initialize your board/network as needed, and keep it alive for the lifetime of
Parasol. `prsl_init` takes a pointer to this server and wires the HTTP routes
and embedded assets; `prsl_start` creates the `/api/events` WebSocket endpoint
and begins serving.

> **Security note:** Parasol adds no authentication, and plain HTTP is not
> encrypted; anyone who can reach the device on the network can use enabled
> settings, upload, and reboot endpoints. The example AP password must be at
> least 8 characters (replace `CHANGE-ME-AP` before use). Password fields
> are write-only, but a secret still crosses the wire once on set/clear over
> plain HTTP, and NVS/RAM storage is neither encrypted nor zeroized.
> Cross-origin hardening is built in: mutating JSON POST routes require
> `Content-Type: application/json` (`415` otherwise, before the body is
> parsed/applied), no CORS headers or `OPTIONS` handling are added, and
> `/api/events` WebSocket upgrades reject a present foreign `Origin` with `403`
> (missing `Origin` is allowed for non-browser clients; `Origin: null` is
> rejected). These are mitigations, not authentication: DNS rebinding remains
> possible when an attacker controls both `Origin` and `Host`, and a
> TLS/reverse proxy must preserve the external `Host` including a non-default
> port. Use TLS or a proxy and an application-level gate such as
> [`examples/secure/README.md`](../../examples/secure/README.md); see
> [Passwords and security](../reference/behavior.md#passwords-and-security).

---

## Step 2: Load and validate values

Parasol calls each field's `on_get` callback at init (and on `prsl_reset`) to
load persisted values. The example's loaders read NVS and return static
buffers:

```c
static const char *load_ssid(void) {
    nvs_handle_t h;
    static char buf[64];
    if (nvs_open("parasol", NVS_READONLY, &h) == ESP_OK) {
        size_t len = sizeof(buf);
        if (nvs_get_str(h, "wifi.ssid", buf, &len) == ESP_OK) {
            nvs_close(h);
            return buf;
        }
        nvs_close(h);
    }
    return "MyNetwork";
}

static const char *load_pass(void) {
    nvs_handle_t h;
    static char buf[64];
    if (nvs_open("parasol", NVS_READONLY, &h) == ESP_OK) {
        size_t len = sizeof(buf);
        if (nvs_get_str(h, "wifi.pass", buf, &len) == ESP_OK) {
            nvs_close(h);
            return buf;
        }
        nvs_close(h);
    }
    return "";
}
```

`on_set` receives a typed `prsl_val_t` on every value change and on Save. The
callback owns accepting the change:

```c
static esp_err_t on_ssid_change(const char *group_id, const char *key,
                                const prsl_val_t *value) {
    (void)key;
    printf("%s changed\n", group_id);
    if (value->kind != PRSL_VAL_STRING || !value->u.str) return ESP_ERR_INVALID_ARG;
    if (strlen(value->u.str) > 32) return ESP_ERR_INVALID_ARG;
    prsl_set_val("wifi.ssid", value);
    prsl_set_dirty(true);
    return ESP_OK;
}
```

Return `ESP_OK` to accept, or anything else to reject. Writing the value back
with `prsl_set_val` (or a `prsl_set_*` setter) accepts it; write nothing to
discard it. Mark dirty only when applied values differ from persisted values.
`load_pass` returns the real secret internally so the library store holds it;
the library never sends a `PRSL_PASSWORD` value back to the browser. The
ownership and concurrency rules are in the
[behavior reference](../reference/behavior.md).

---

## Step 3: Register groups and fields

Register every group before its fields and buttons, and finish all
registration before `prsl_init`. A group ID is also its DOM/JSON key; do not
start it with `_` (reserved for protocol metadata).

```c
prsl_add_group("wifi", "Wi-Fi Setup");
prsl_add_group("system", "System Status");

static const prsl_field_opts_t ssid_opts = {
    .on_get = load_ssid,
    .on_set = on_ssid_change,
    .help   = "Network name - 1-32 characters",
    .attrs  = "{\"required\":true,\"maxlength\":32}",
};
prsl_add_field(PRSL_TEXT, "wifi", "ssid", "SSID", &ssid_opts);

static const prsl_field_opts_t pass_opts = {
    .on_get = load_pass,
    .help   = "At least 8 characters",
};
prsl_add_field(PRSL_PASSWORD, "wifi", "pass", "Password", &pass_opts);

static const prsl_field_opts_t uptime_opts = { .is_status = true };
prsl_add_field(PRSL_TEXT, "system", "uptime", "Uptime", &uptime_opts);
```

`PRSL_PASSWORD` is write-only: the wire carries `"set": true|false` and no
`value`. A stored password appears as bullets (`•`, repeated positive-integer
`attrs.minlength` or 8, capped at 256) with a **Clear** button unless the field
sets `clear_disabled = true` (presentation only; reject `PRSL_VAL_NULL` in
`on_set` to forbid clearing). Type a new password to replace it, or press
**Clear** to send an explicit `value: null`; omitted, missing, or empty input
keeps the stored secret. The exact rendered bullet-mask string is reserved and
unsupported as a password. Keep the store synchronized with `prsl_set_*` in
`on_set`, and never log or echo the password. See
[Password fields](../../API_REFERENCE.md#password-fields) and
[Passwords and security](../reference/behavior.md#passwords-and-security).

Use `prsl_add_field_opts` for select/radio option lists, or for initial
suggestions on an editable text field. Use `prsl_add_file_field` for uploads
and `prsl_add_button` for one-shot actions. Field types, option validation,
and examples are in
[`API_REFERENCE.md`](../../API_REFERENCE.md#fields).

---

## Step 4: Save and optionally reset

`on_save` runs after the `on_set` callbacks for the fields in the Save request
accept their values. Read the applied values with `prsl_get` or the typed
getters and persist them:

```c
static esp_err_t save_to_nvs(void) {
    nvs_handle_t h;
    if (nvs_open("parasol", NVS_READWRITE, &h) != ESP_OK) return ESP_FAIL;
    const char *ssid = prsl_get("wifi.ssid");
    if (ssid) nvs_set_str(h, "wifi.ssid", ssid);
    const char *pass = prsl_get("wifi.pass");
    if (pass) nvs_set_str(h, "wifi.pass", pass);
    nvs_commit(h);
    nvs_close(h);
    printf("Saved to NVS\n");
    return ESP_OK;
}
```

Return `ESP_OK` on success; Parasol then clears dirty and pushes the update.
Returning an error leaves dirty set and reports a Save failure. The example
passes `NULL` for reset, so Reset is hidden. If you register an `on_reset`
callback, it reloads persisted values for the Reset action and is shown when
the form is dirty (or `always_show_save` is enabled). See
[`API_REFERENCE.md`](../../API_REFERENCE.md#callbacks).

---

## Step 5: Initialize and start Parasol

With all groups and fields registered, call `prsl_init` with the server and
callbacks, then start serving:

```c
prsl_init(&server, save_to_nvs, NULL, NULL);
prsl_start();
```

`prsl_init` wires the HTTP routes and embedded assets and loads initial values.
`prsl_start` creates/attaches the `/api/events` WebSocket endpoint and starts
the async server. The `esp_err_t` return values should be checked in production
firmware. Lifecycle rules, including teardown with `prsl_stop`, are in
[`API_REFERENCE.md`](../../API_REFERENCE.md#lifecycle).

---

## Step 6: Update status in the loop

Update status values from your main loop and ask Parasol to send them:

```c
prsl_set_str("system.uptime", buf);
prsl_broadcast_status();
```

Setters do not broadcast automatically, so batch related updates and call
`prsl_push()` (settings) or `prsl_broadcast_status()` (status) afterward.
Status fields are read-only in the browser. Use `prsl_message` for transient
user-facing messages and button/option updates for asynchronous actions.

---

## Next steps

- Follow the focused Wi-Fi setup in
  [`examples/wifi/README.md`](../../examples/wifi/README.md).
- Read the complete [C API reference](../../API_REFERENCE.md).
- Understand [runtime behavior and state](../reference/behavior.md) and
  [build-time configuration](../reference/configuration.md).
- Inspect the upload and guarded-UI examples in
  [`examples/upload/main.c`](../../examples/upload/main.c) and
  [`examples/secure/README.md`](../../examples/secure/README.md).
