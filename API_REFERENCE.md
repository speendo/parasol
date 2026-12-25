# PRSL C API Reference

Embedded web configuration UI for ESP32. Register groups, fields, and buttons
in C, serve static assets from flash, and push live status updates over
WebSocket — all from firmware.

> Stability policy: see [Stability](README.md#stability) in the README.

## Table of Contents

- [Boilerplate](#boilerplate)
- [Lifecycle](#lifecycle)
  - [Initialization and start](#initialization-and-start)
  - [Reload persisted values](#reload-persisted-values)
  - [Shutdown](#shutdown)
  - [Capability queries](#capability-queries)
- [Groups](#groups)
- [Fields](#fields)
  - [Field types](#field-types)
  - [Field options](#field-options)
    - [Attrs format](#attrs-format)
  - [Password fields](#password-fields)
  - [Simple fields](#simple-fields)
  - [Select and radio fields](#select-and-radio-fields)
  - [Replaceable options and text suggestions](#replaceable-options-and-text-suggestions)
  - [File Upload](#file-upload)
- [Buttons](#buttons)
  - [Registration](#registration)
  - [Runtime state](#runtime-state)
  - [Invocation and handler contract](#invocation-and-handler-contract)
- [Callbacks](#callbacks)
  - [Save](#save)
  - [Reset](#reset)
  - [Reboot](#reboot)
- [Runtime value access](#runtime-value-access)
- [Push and broadcast](#push-and-broadcast)
- [Dirty state](#dirty-state)

---

## Boilerplate

The minimum shape of a Parasol integration. Register all groups, fields, and
buttons before `prsl_init`; only then start the server.

```c
#include "prsl.h"                /* Parasol C API (brings esp_err.h) */
#include "ESPAsyncWebServer.h"   /* AsyncWebServer object passed to prsl_init */

/* Save callback: persist applied values; ESP_OK clears dirty and pushes. */
static esp_err_t on_save(void) {
    return ESP_OK;
}

void setup_ui(AsyncWebServer *server) {
    /* Register every group, field, and button before prsl_init. */
    prsl_add_group("system", "System");
    prsl_add_field(PRSL_TEXT, "system", "name", "Name", NULL); /* NULL opts = no callbacks/help */

    /* prsl_init wires routes, WebSocket, and assets; prsl_start begins serving. */
    prsl_init(server, on_save, NULL, NULL);
    prsl_start();
}
```

`ESPAsyncWebServer` is needed in the sketch that constructs and passes the
`AsyncWebServer`; its `AsyncTCP` transport and cJSON dependency are resolved by
the Arduino-ESP32 core/library setup described in the
[README](README.md#installing-on-esp32).

For a complete NVS-backed sketch, see
[`examples/basic/main.c`](examples/basic/main.c) and the
[quick-start walkthrough](docs/guides/quick-start.md). Runtime behavior is
described in [the behavior reference](docs/reference/behavior.md).

---

## Lifecycle

### Initialization and start

```c
/**
 * @brief Load initial values and wire HTTP routes/assets after registration.
 * @param server    Caller-owned, initialized AsyncWebServer.
 * @param on_save   Persist callback, or NULL for no persistence.
 * @param on_reset  Reset callback, or NULL to hide Reset.
 * @param on_reboot Reboot callback, or NULL to hide Reboot.
 * @return ESP_OK on success.
 */
esp_err_t prsl_init(AsyncWebServer *server, prsl_save_cb_t on_save,
                    prsl_reset_cb_t on_reset, prsl_reboot_cb_t on_reboot);

/**
 * @brief Attach the /api/events WebSocket endpoint and start the server.
 * @return ESP_OK on success, ESP_ERR_INVALID_STATE if not initialized or already started.
 */
esp_err_t prsl_start(void);
```

`prsl_init` snapshots the registered controls, loads initial values via each
field's `on_get` callback, wires the HTTP routes, and serves the embedded
assets. `on_save`, `on_reset`, and `on_reboot` are device-wide lifecycle
callbacks rather than per-field callbacks: `prsl_init` stores them while
wiring the Save, Reset, and Reboot routes. A `NULL` reset or reboot callback
hides that action, and Parasol reports the resulting capabilities in `_meta`
and through `prsl_has_reset()` / `prsl_has_reboot()`.

The [`on_save`](#save), [`on_reset`](#reset), and [`on_reboot`](#reboot)
callbacks are documented in Callbacks. `server` must be initialized by the
caller. Call `prsl_init` once after all registration and then call
`prsl_start` to attach `/api/events`, start the server, and begin serving.
`prsl_start` returns `ESP_ERR_INVALID_STATE` if the library is not initialized
or has already started.

The HTTP routes wired by `prsl_init` are `/api/settings/save`,
`/api/settings/reset`, `/api/system/reboot`, `/api/button`, and the upload
endpoints. Mutating POST routes require `Content-Type: application/json` and
return `415` otherwise; `/api/events` WebSocket upgrades reject a foreign
`Origin` with `403`. Details of their payloads and cross-origin limits are in
[`WS_PROTOCOL.md`](WS_PROTOCOL.md).

### Reload persisted values

```c
/**
 * @brief Re-run every field's on_get and push the refreshed settings.
 * @return ESP_OK on success, ESP_ERR_INVALID_STATE if uninitialized or uploading.
 */
esp_err_t prsl_reset(void);
```

`prsl_reset` calls every field's [`on_get`](#field-options) callback again
(including status fields), replaces the applied values with the returned
values, clears dirty, and pushes a settings snapshot to connected clients.
Fields without `on_get` become `null`, and updated status values are not
broadcast until you also call `prsl_broadcast_status()`. Use it for
**firmware-initiated** reloads from your persistence layer — for example after
an external configuration import or a maintenance command.

It is an application-callable helper, **not** the handler for the UI Reset
button. That button calls the [`on_reset`](#reset) callback registered with
`prsl_init`, and `prsl_reset` does not invoke it. Use `on_reset` when the user
initiates a reset and you want to control exactly which values are reloaded,
or update specific fields with `prsl_set_*` when live status or untouched
values should be preserved. `prsl_reset` returns `ESP_ERR_INVALID_STATE` when
the library is not initialized or an upload is in progress.

### Shutdown

```c
/**
 * @brief Tear down Parasol: close clients, stop the server, free the store.
 * Call from the main task at a quiet moment, never from a request callback.
 * @return ESP_OK on success, ESP_ERR_INVALID_STATE if not initialized or already stopped.
 */
esp_err_t prsl_stop(void);
```

`prsl_stop` is a shutdown call, not a reboot step. A typical use is a temporary
setup mode: keep the UI available for one-time provisioning or configuration
(such as connecting to Wi-Fi or changing settings right after power-up), then
call `prsl_stop()` from the main loop when that task is finished and continue
without the web UI.

Call `prsl_stop` from the main task (`setup()`/`loop()`) at a quiet moment,
when no request is in progress. Never call it from any library callback —
[`on_get`](#field-options), [`on_set`](#field-options), [`on_upload`](#file-upload),
[`on_press`](#buttons), [`on_save`](#save), [`on_reset`](#reset), or
[`on_reboot`](#reboot). Request callbacks run inside requests whose state
teardown needs; `on_get` runs while loading values.

Rebooting does not require `prsl_stop`: do pre-reboot cleanup in
[`on_reboot`](#reboot) and call `esp_restart()`. For an orderly shutdown, set a flag in `on_reboot`
and call `prsl_stop()` followed by `esp_restart()` from the main loop. The
library rejects new HTTP requests with `503 Stopping` once teardown begins.

`prsl_stop` closes WebSocket clients, removes the WS handler, stops the server
(`server->end()`), frees the store, and clears callbacks and initialized state.
The `AsyncWebServer` object remains owned by the caller; to re-initialize on
the same object, call `server->reset()` first. It returns
`ESP_ERR_INVALID_STATE` if the library is not initialized or has already
stopped. Teardown races and upload abort details are in
[the behavior reference](docs/reference/behavior.md).

### Capability queries

```c
/** @brief Return true when an on_reset callback was registered. */
bool prsl_has_reset(void);

/** @brief Return true when an on_reboot callback was registered. */
bool prsl_has_reboot(void);
```

Return whether a non-`NULL` [`on_reset`](#reset) or [`on_reboot`](#reboot)
callback was registered with `prsl_init`. The Reset and Reboot controls use
these checks; Reset is shown only when dirty (or `always_show_save` is
enabled).

---

## Groups

Groups are top-level sections rendered as accordion panels. The group ID is
used as the JSON key and DOM prefix.

```c
/**
 * @brief Register a group before adding its fields and buttons.
 * @param group_id Group id; must not start with '_'.
 * @param label    Display label, or NULL to let the browser derive it from group_id.
 * @return ESP_OK on success; re-registering the same id and label is a no-op.
 */
esp_err_t prsl_add_group(const char *group_id, const char *label);
```

`group_id` must not start with `_`; the `_` namespace is reserved for protocol
meta fields such as `_meta`. Re-registering the same id and label is a no-op;
reusing an id with a different label returns `ESP_ERR_INVALID_STATE`.
`label == NULL` omits the label and the browser derives a display title from
the ID (camelCase/snake_case splitting, title-cased). Register a group before
its fields and buttons; registering into an unknown group returns
`ESP_ERR_NOT_FOUND`.

```c
prsl_add_group("wifi", "Wi-Fi Setup");
prsl_add_group("system", "System Status");
prsl_add_group("auto_label_group", NULL); /* renders as "Auto Label Group" */
```

---

## Fields

### Field types

`prsl_type_t` chooses the browser widget:

| `prsl_type_t` | HTML rendered | Notes |
|---|---|---|
| `PRSL_TEXT`* | `<input type="text">` | Editable settings text |
| `PRSL_NUMBER`* | `<input type="number">` | Stored as a JSON number |
| `PRSL_PASSWORD` | `<input type="password">` | Write-only: wire carries boolean `set`, never `value`; see [Password fields](#password-fields) |
| `PRSL_EMAIL`* | `<input type="email">` | Browser validates email format |
| `PRSL_TEL`* | `<input type="tel">` | |
| `PRSL_URL`* | `<input type="url">` | Browser validates URL format |
| `PRSL_COLOR`* | `<input type="color">` | Hex string, e.g. `"#ff0000"` |
| `PRSL_SWITCH` | `<input type="checkbox" role="switch">` | True/false toggle |
| `PRSL_CHECKBOX` | `<input type="checkbox">` | Three states: true, false, or `null` (indeterminate) |
| `PRSL_RANGE` | `<input type="range">` | Use `attrs` for `min`/`max`/`step` |
| `PRSL_TEXTAREA` | `<textarea>` | Multi-line text |
| `PRSL_RADIO` | Radio group in `<fieldset>` | Use `prsl_add_field_opts` |
| `PRSL_SELECT` | `<select>` | Use `prsl_add_field_opts` |
| `PRSL_FILE` | File input + Upload button | Use `prsl_add_file_field`, not `prsl_add_field` |

Status fields (`is_status = true`) render read-only/disabled and are updated by
status broadcasts. A key is unique within its group; keys must not contain dots
because dots separate group and key in path strings such as `wifi.ssid`.

\* These are HTML `<input>` type variants rather than separate widgets. With an
`options` list, an editable settings `PRSL_TEXT` field adds an accessible
suggestion dropdown; there is no separate combobox field type, and the input
always remains manually editable.

### Field options

A field does not need callbacks. To load one persisted value, provide just an
`on_get`:

```c
static const char *load_name(void) {
    return "Device";
}

static const prsl_field_opts_t name_opts = {
    .on_get = load_name,
    .help   = "Device name",
};

prsl_add_field(PRSL_TEXT, "system", "name", "Name", &name_opts);
```

To validate and accept changes, add an `on_set`. It receives a typed
`prsl_val_t` and writes an accepted value back with `prsl_set_val`; mark dirty
when the applied value differs from what is persisted:

```c
static esp_err_t on_name_change(const char *group_id, const char *key,
                                const prsl_val_t *value) {
    (void)group_id; (void)key;
    if (value->kind != PRSL_VAL_STRING || !value->u.str) return ESP_ERR_INVALID_ARG;
    prsl_set_val("system.name", value);
    prsl_set_dirty(true);
    return ESP_OK;
}
```

Add it to the options struct; the same struct can carry browser validation
hints through `attrs`:

```c
static const prsl_field_opts_t editable_name_opts = {
    .on_get = load_name,
    .on_set = on_name_change,
    .help   = "Device name",
    .attrs  = "{'maxlength':32,'placeholder':'Device'}",
};
prsl_add_field(PRSL_TEXT, "system", "name", "Name", &editable_name_opts);
```

For read-only telemetry, set `is_status` and register the field in a status
group:

```c
static const prsl_field_opts_t uptime_opts = { .is_status = true };
prsl_add_field(PRSL_TEXT, "system", "uptime", "Uptime", &uptime_opts);
```

The complete `prsl_field_opts_t` definition and the shared callback/value types
follow. `prsl_get_cb_t` returns a persisted string, `prsl_set_cb_t` handles a
typed change, and `prsl_val_t` carries the value passed to `on_set`.

```c
/** @brief Type tag for a prsl_val_t value. */
typedef enum {
    PRSL_VAL_STRING,
    PRSL_VAL_NUMBER,
    PRSL_VAL_BOOL,
    PRSL_VAL_NULL
} prsl_val_kind_t;

/** @brief Discriminated value passed to on_set and prsl_set_val. */
typedef struct {
    prsl_val_kind_t kind;
    union {
        const char *str;   /* PRSL_VAL_STRING */
        double      num;   /* PRSL_VAL_NUMBER */
        bool        b;     /* PRSL_VAL_BOOL */
    } u;
} prsl_val_t;

/** @brief Load a persisted string value; NULL means the type default. */
typedef const char *(*prsl_get_cb_t)(void);

/** @brief Validate/accept a typed value change; return ESP_OK to accept. */
typedef esp_err_t (*prsl_set_cb_t)(const char *group_id, const char *key,
                                   const prsl_val_t *value);

/** @brief Per-field callbacks, status flag, help text, and HTML attrs. */
typedef struct {
    bool           is_status;
    prsl_get_cb_t  on_get;
    prsl_set_cb_t  on_set;
    const char    *help;
    const char    *attrs;
    bool           clear_disabled;
} prsl_field_opts_t;
```

| Field | Description |
|---|---|
| `is_status` | `true` renders a read-only status field; default `false`. |
| `on_get` | Called once per field at init (and by `prsl_reset`) to load a persisted string value. `NULL` starts empty; for `PRSL_CHECKBOX`, `NULL` means indeterminate. For `PRSL_PASSWORD`, return the real secret stored internally; the library never serializes it. |
| `on_set` | Called on value changes and on Save with a typed `prsl_val_t`. `NULL` auto-accepts. The callback decides whether to accept or transform the change: accept by writing back with `prsl_set_val`/`prsl_set_*`, or write nothing to discard. Return anything other than `ESP_OK` to reject. Persistence happens in `on_save`. For `PRSL_PASSWORD`, see [Password fields](#password-fields). |
| `help` | Helper text shown below the field; `NULL` means none. |
| `attrs` | JSON string of extra HTML attributes; see [Attrs format](#attrs-format). |
| `clear_disabled` | Password presentation only; default `false` shows the Clear control for editable settings password fields when a secret is set, `true` hides it. Ignored for non-password and status fields. It does not block a direct `value: null` clear; reject `PRSL_VAL_NULL` in `on_set` if clearing must be forbidden. |

`prsl_val_kind_t` values are `PRSL_VAL_STRING`, `PRSL_VAL_NUMBER`,
`PRSL_VAL_BOOL`, and `PRSL_VAL_NULL`. The `value` pointer is valid only for
the duration of the `on_set` call. `on_set` should be idempotent because a
reconnect or retry can replay an apply; it should store values the widget can
display. An `on_set` rejection aborts the apply/Save batch at the first
rejected field. The complete write/ack/dirty flow is in
[the behavior reference](docs/reference/behavior.md).

#### Attrs format

`attrs` is a C string containing a JSON object of HTML attributes. Single
quotes in the C string are normalized to double quotes before parsing, so both
`"{'maxlength':32}"` and `"{\"maxlength\":32}"` work. The parsed object is
cached at registration and sent as `opts.attrs`; the browser applies it to the
rendered control.

```json
{"required": true, "maxlength": 32}
```

Supported attributes include `required`, `min`, `max`, `maxlength`,
`minlength`, `pattern`, `step`, `placeholder`, and `autocomplete`. They are
applied to rendered input/select/textarea/file controls; radio groups
currently do not apply `attrs` to their inputs. These are browser
validation/presentation hints, not security boundaries; validate untrusted
values on the device.

### Password fields

`PRSL_PASSWORD` fields are write-only end to end. The store keeps the real
secret internally so `prsl_get()`/`on_save`/firmware use it normally, but
settings, status, sync replies, pushes/reconnects, and ack payloads never
contain it. Wire opts carry `"set": true|false` (true iff the stored value is a
non-empty string) and no `"value"` key. Editable settings password fields add
`"clearable": false` only when `clear_disabled` is true; status password fields
are write-only too and never render a Clear control.

```c
static const prsl_field_opts_t pass_opts = {
    .on_get  = load_pass,          /* returns the real secret, or "" when unset */
    .on_set  = on_pass_change,     /* handles PRSL_VAL_STRING set and PRSL_VAL_NULL clear */
    .help    = "Stored - type to replace",
    .attrs   = "{\"minlength\":8,\"maxlength\":64}",
};
prsl_add_field(PRSL_PASSWORD, "wifi", "pass", "Password", &pass_opts);
```

- `on_get` returns the real secret; it is loaded into the store and never sent
  to the browser. Keep the library store synchronized with the real secret
  inside `on_set` using `prsl_set_str`/`prsl_set_val` (or via `on_get`). `set`
  is derived from the store, so an `on_set` that keeps its secret only in a
  private static without updating the store reports the wrong `set` state.
- `on_set` receives `PRSL_VAL_STRING` for a non-empty replacement string, or
  `PRSL_VAL_NULL` for an explicit clear (`"value": null`). An omitted field,
  missing `value`, or empty string means keep and never calls `on_set`. Any
  other JSON type rejects the field/batch as invalid.
- Do not reject an explicit clear with `clear_disabled`; that flag is
  presentation only. If firmware must forbid clearing, reject
  `PRSL_VAL_NULL` in `on_set` (the client then shows the rejection).
- Ack `d["group.key"]` for a password is a boolean set state, not the secret.
  A rejected clear/key still appears in `d` with the current set state and in
  `e` naming the key.
- The browser renders a stored password as `•` (U+2022) repeated
  `parseInt(attrs.minlength, 10)` times when that is a positive integer, else
  8 (capped at 256). A stored-password sentinel is valid even if
  `pattern`/`minlength`/`maxlength` cannot match the mask; constraints apply
  only to typed replacements. An untouched sentinel is never sent back.
- A password equal to the exact rendered mask string of `•` characters is
  reserved/unsupported: the browser treats it as the untouched stored-password
  sentinel when `set === true`, so it cannot be set through the bundled UI.
  Use any other password string.
- Clicking Clear discards an unsent draft, waits for any in-flight password
  apply/recovery to finish, then sends `value: null`. Save waits for pending,
  in-flight, or recovering password applies, omits password fields from its
  request body, and aborts if a password apply was rejected or recovery ended
  unresolved. `on_save` reads the decided secret from the store.
- Never log or echo the store's password value from firmware or examples
  (including serial status commands).

Write-only passwords do not make the API secure on their own: a secret still
crosses the wire once on set/clear over plain HTTP, Parasol adds no TLS or
authentication, storage in NVS/RAM is not encrypted or zeroized when replaced,
and `clear_disabled` is only UI presentation. Cross-origin hardening is built
in: every mutating JSON POST route requires `Content-Type: application/json`
(parameters and case tolerated; missing or other types return `415` with
`Expected application/json` before the body is parsed/applied), no CORS headers or
`OPTIONS` handling are added, and `/api/events` WebSocket upgrades reject a
present `Origin` other than exact `http://<Host>` or `https://<Host>`
(case-insensitive, including a non-default port) with `403 Forbidden origin`.
Missing `Origin` is allowed for non-browser clients; `Origin: null` is
rejected. These checks are mitigations, not authentication: there is no auth or
CORS read access, DNS rebinding remains possible if an attacker controls both
`Origin` and `Host`, and a TLS/reverse proxy must preserve the external `Host`
including a non-default port. See
[the behavior reference](docs/reference/behavior.md#passwords-and-security),
[`WS_PROTOCOL.md`](WS_PROTOCOL.md#http-endpoints), and
[the secure example](examples/secure/README.md).

### Simple fields

```c
/**
 * @brief Register a simple field with no initial option list.
 * @param type     Field type from prsl_type_t.
 * @param group_id Existing group id.
 * @param key      Unique field/button key within the group; no dots.
 * @param label    Display label.
 * @param opts     Per-field options, or NULL.
 * @return ESP_OK on success.
 */
esp_err_t prsl_add_field(prsl_type_t type, const char *group_id, const char *key,
                         const char *label, const prsl_field_opts_t *opts);
```

`opts` may be `NULL` for a field with no callbacks, help, or attrs. Use
`prsl_add_field_opts` when the field needs an initial option list. Examples
use `static const prsl_field_opts_t` objects (not inline compound literals in
C++).

```c
static const prsl_field_opts_t name_opts = {
    .on_get = load_name,
    .on_set = on_name_change,
    .help   = "Device name",
    .attrs  = "{'required':true,'maxlength':32}",
};
prsl_add_field(PRSL_TEXT, "system", "name", "Name", &name_opts);

prsl_add_field(PRSL_NUMBER, "gpio", "pin", "Pin Number", NULL);

static const prsl_field_opts_t brightness_opts = {
    .help  = "0–255",
    .attrs = "{\"min\":0,\"max\":255}",
};
prsl_add_field(PRSL_RANGE, "led", "brightness", "Brightness", &brightness_opts);

static const prsl_field_opts_t status_opts = { .is_status = true };
prsl_add_field(PRSL_TEXT, "system", "uptime", "Uptime", &status_opts);
```

### Select and radio fields

```c
/**
 * @brief Register a field with an initial borrowed option list.
 * Options apply to select/radio (settings or status) and editable text
 * suggestions. Values must be unique; invalid options return
 * ESP_ERR_INVALID_ARG without adding the field.
 */
esp_err_t prsl_add_field_opts(prsl_type_t type, const char *group_id,
                              const char *key, const char *label,
                              const char *options[][2], int option_count,
                              const prsl_field_opts_t *opts);
```

`options` is a `[value, label]` pair array. At registration the strings are
borrowed static storage (not copied), so they must outlive the field. Select
and radio fields are supported in settings and status; editable
(non-status) `PRSL_TEXT` fields may also receive suggestions. The same
validation applies to registration and runtime replacement: `option_count`
must be non-negative, pairs and strings must be non-null, values must be
unique, and unsupported types or status text options return
`ESP_ERR_INVALID_ARG` without adding/changing the field. `opts` may be `NULL`.

```c
static const char *mode_opts[][2] = {
    {"station", "Station Mode"},
    {"ap",      "Access Point"},
    {"ap_sta",  "AP + Station"},
};
static const prsl_field_opts_t mode_field_opts = {
    .on_set = on_mode_change,
    .help   = "Operating mode",
};
prsl_add_field_opts(PRSL_SELECT, "wifi", "mode", "Wi-Fi Mode",
    mode_opts, 3, &mode_field_opts);

static const char *role_opts[][2] = {
    {"client", "Client"},
    {"server", "Server"},
};
prsl_add_field_opts(PRSL_RADIO, "cluster", "role", "Role",
    role_opts, 2, NULL);
```

### Replaceable options and text suggestions

```c
/**
 * @brief Replace a field's option list with store-owned copies.
 * Supported for select/radio and editable text fields; NULL/0 clears.
 * Invalid or duplicate updates leave the previous list intact.
 * @return ESP_OK on success, ESP_ERR_INVALID_ARG/NOT_FOUND/NO_MEM on failure.
 */
esp_err_t prsl_set_field_options(const char *group_id, const char *key,
                                 const char *options[][2], int option_count);
```

Replace a field's complete option list at runtime. Supported targets are select
and radio fields in settings or status, and editable text fields for
suggestions; status text fields and other types are rejected. The library
copies every value and label, so the caller's arrays may be released
immediately after the call returns. Pass `NULL, 0` to clear the list. Duplicate
values, null strings, negative counts, unknown fields, and allocation failure
leave the previous list intact.

Replacing options is not a value update: it never changes the field's value,
marks the form dirty, or triggers apply/save. The client updates the existing
widget in place and preserves drafts and selections by value; a removed
selection stays displayed until the user or device changes it. Status values
remain authoritative. Editable text suggestions render as an accessible
client-side combobox with keyboard/touch selection and ARIA semantics while
always leaving the input editable for manual entry. When the WebSocket is
started, a successful update broadcasts a `type:"options"` patch; see
[`WS_PROTOCOL.md`](WS_PROTOCOL.md) and
[the behavior reference](docs/reference/behavior.md).

```c
static const char *networks[][2] = {
    {"HomeNet", "HomeNet (-48 dBm)"},
    {"CafeGuest", "CafeGuest (-67 dBm)"},
};
prsl_set_field_options("wifi", "ssid", networks, 2);
/* later, when the scan list is empty: */
prsl_set_field_options("wifi", "ssid", NULL, 0);
```

A text field may also be registered with an initial suggestion list using
`prsl_add_field_opts`; see [Select and radio fields](#select-and-radio-fields).

### File Upload

A file field streams a selected file to a firmware callback in chunks.
Parasol owns transport, limits, and browser UI; firmware owns storage,
content validation, commit/rollback, and dirty semantics. File fields are
settings-only and their value is a read-only **file label** string.

```c
/** @brief Lifecycle event delivered to an upload callback. */
typedef enum {
    PRSL_UPLOAD_META,   /* metadata only, once before any CHUNK */
    PRSL_UPLOAD_CHUNK,  /* data bytes; zero or more */
    PRSL_UPLOAD_END,    /* body complete; commit here; once */
    PRSL_UPLOAD_ABORT   /* client gone / timeout / prsl_stop; cleanup */
} prsl_upload_event_t;

/** @brief One upload callback event and its metadata/data pointers. */
typedef struct {
    prsl_upload_event_t event;
    const char *group_id;
    const char *key;
    const char *name;
    const char *mime;
    size_t size;
    size_t offset;
    const uint8_t *data;
    size_t len;
    char *err;
    size_t err_len;
    int status;
} prsl_upload_t;

/** @brief Handle upload events; runs in AsyncTCP and must return promptly. */
typedef esp_err_t (*prsl_upload_cb_t)(prsl_upload_t *u);

/** @brief Per-file-field callbacks, metadata, limits, and presentation. */
typedef struct {
    prsl_get_cb_t    on_get;
    prsl_upload_cb_t on_upload;
    const char      *accept;
    size_t           max_size;
    uint32_t         idle_timeout_ms;
    const char      *help;
    const char      *attrs;
} prsl_file_opts_t;

/**
 * @brief Register a file field; on_upload is required.
 * @return ESP_OK on success, ESP_ERR_INVALID_ARG/NOT_FOUND/INVALID_STATE/NO_MEM.
 */
esp_err_t prsl_add_file_field(const char *group_id, const char *key,
                              const char *label, const prsl_file_opts_t *opts);

/** @brief Return true while any upload is active. */
bool prsl_is_uploading(void);
```

`prsl_file_opts_t` fields:

| Field | Description |
|---|---|
| `on_get` | Optional loader for the current file label, like any other field value. |
| `on_upload` | Required upload callback; receives events in AsyncTCP and must return promptly. |
| `accept` | Optional file policy filter (extensions/MIME types). The device enforces it against the declared filename/MIME (`415`), but metadata is client-supplied, so it is not a content or security guarantee; validate actual content in `on_upload`. |
| `max_size` | Device-enforced byte limit; `0` means no limit. Empty files are always rejected. |
| `idle_timeout_ms` | Inactivity timeout; `0` uses the 30,000 ms default. Device-only and never sent to the browser. |
| `help` | Optional help text shown below the control. |
| `attrs` | Optional extra HTML input attributes as JSON (same format as [Attrs format](#attrs-format)); presentation-only. |

Keep `accept`, `max_size`, and `idle_timeout_ms` in their typed fields rather
than smuggling them through `attrs`. `prsl_add_field(PRSL_FILE, ...)` returns
`ESP_ERR_INVALID_ARG`; always use `prsl_add_file_field`.

The callback lifecycle:

- Runs in the AsyncTCP task; return promptly (a blocking callback also blocks
  teardown).
- `META` is metadata-only; `CHUNK` may occur zero or more times; then `END` or
  `ABORT`.
- `data` is valid only during `CHUNK`; `name`, `size`, and `mime` are valid on
  every event.
- Returning non-`ESP_OK` from `META`/`CHUNK`/`END` rejects the upload. Write a
  reason to `u->err` and optionally set `u->status` (clamped 400–599; defaults
  400 for `META`/`CHUNK` and 500 for `END`).
- `ABORT` is the cleanup signal: it fires exactly once for every upload that
  reached `META`, unless `END` succeeded. Its return value and status are
  ignored.

```text
        +---------+
        |  META   |  metadata once (name, size, mime)
        +---------+
             |
             |  reject / transport drop / timeout / stop
             +----------------------------+
             v                            |
        +---------+                       |
        | CHUNK*  |  zero or more chunks  |
        +---------+                       |
             |                            |
             |  reject / transport drop / timeout / stop
             +----------------------------+
             v                            |
        +---------+                       |
        |  END    |  commit here          |
        +---------+                       |
             |                            v
             | error/reject        +---------+
             +-------------------->|  ABORT  |  cleanup once
             |                     +---------+
             v
        +---------+
        | ESP_OK  |
        +---------+
             |
             v
         complete
        (no ABORT)
```

Uploaded names and transport rules:

- The uploaded name must be a non-empty basename, at most 127 bytes after URL
  decoding, with no `/`, `\`, control characters, `.` or `..`.
- The browser preflight is advisory; the device re-checks all names, sizes,
  and limits.
- HTTP endpoints and status codes are documented in
  [`WS_PROTOCOL.md`](WS_PROTOCOL.md).

See [`examples/upload/main.c`](examples/upload/main.c) for a complete example
and [the behavior reference](docs/reference/behavior.md) for teardown/upload
interactions.

`prsl_is_uploading()` returns true while any upload is active. Save, Reset,
Reboot, and another upload are rejected with `409` during an upload; buttons
are not globally locked, so the application decides whether a button should
check this and stay disabled.

---

## Buttons

A button is a one-shot, server-owned control attached to a group. It has no
value and never participates in value apply, dirty state, Save, Reset, or
status. Buttons do appear in full settings snapshots and `action:"sync"`
replies, and runtime changes use `type:"button"` patches. Buttons and fields
share registration order within a group, so a button may appear between fields
without a position argument. A group may contain only buttons and still render.

### Registration

```c
/** @brief Supported button appearance variants. */
typedef enum {
    PRSL_BUTTON_PRIMARY = 0,
    PRSL_BUTTON_SECONDARY,
    PRSL_BUTTON_CONTRAST
} prsl_button_variant_t;

/** @brief Handle a button press; return ESP_OK when work has started. */
typedef esp_err_t (*prsl_button_cb_t)(void);

/** @brief Per-button registration options. */
typedef struct {
    prsl_button_cb_t on_press;
    const char *help;
    prsl_button_variant_t variant;
    bool outline;
    bool disabled;
} prsl_button_opts_t;

/**
 * @brief Register a one-shot button in an existing group.
 * The key is unique across fields and buttons; on_press is required.
 * @return ESP_OK, ESP_ERR_INVALID_ARG/NOT_FOUND/INVALID_STATE/NO_MEM.
 */
esp_err_t prsl_add_button(const char *group_id, const char *key,
                          const char *label, const prsl_button_opts_t *opts);
```

`opts` and `opts->on_press` are required; `label`, `group_id`, and `key` must
be non-empty. The key must be unique across fields and buttons in the group.
`help == NULL` is stored as `""`; `variant` defaults to `PRSL_BUTTON_PRIMARY`;
`outline` adds the outline modifier; `disabled` sets the initial disabled
state. The library copies the label/help strings. Unknown groups return
`ESP_ERR_NOT_FOUND`; duplicate keys return `ESP_ERR_INVALID_STATE`; malformed
arguments/variants return `ESP_ERR_INVALID_ARG`; allocation failures return
`ESP_ERR_NO_MEM`. Buttons are settings controls only (no status buttons) and
must be registered before `prsl_init`.

### Runtime state

```c
/** @brief Complete runtime button replacement state. */
typedef struct {
    const char *label;
    const char *help;
    prsl_button_variant_t variant;
    bool outline;
    bool enabled;
} prsl_button_state_t;

/**
 * @brief Replace a button's label, help, appearance, and enabled state.
 * Strings are copied; a successful change broadcasts a button patch.
 * @return ESP_OK, ESP_ERR_INVALID_ARG/NOT_FOUND/NO_MEM.
 */
esp_err_t prsl_set_button(const char *group_id, const char *key,
                          const prsl_button_state_t *state);
```

Replace a button's label, help, appearance, and enabled state at runtime.
`state` and `state->label` are required; `help == NULL` becomes `""`;
`enabled == false` disables invocation. The store copies the strings before
swapping them; invalid variants/arguments return `ESP_ERR_INVALID_ARG`,
unknown buttons return `ESP_ERR_NOT_FOUND`, and allocation failure leaves the
old state intact. A successful change broadcasts a `type:"button"` patch when
the WebSocket is started (see [`WS_PROTOCOL.md`](WS_PROTOCOL.md)). This never
touches field values, drafts, dirty state, Save, or Reset.

### Invocation and handler contract

Pressing a button sends `POST /api/button` with a JSON body
`{"group":"...","key":"..."}`. The handler runs in the HTTP/AsyncTCP task and
must start work promptly rather than blocking for long operations. Return
`ESP_OK` when the action has started; any other result rejects the request
with `500 Button failed`. Invalid requests return `400`, unknown buttons `404`,
and disabled or currently executing buttons `409 Button unavailable`.

The device owns button availability: `prsl_set_button` sets the store's
enabled/disabled state, and the device enforces it. Pressing a disabled or
currently executing button returns `409 Button unavailable`, even if a stale
or modified page displays it differently. The browser's disabled attribute is
only a view of that state; it cannot grant or remove permission, and
`enabled: true` is not authorisation. A raw client or another tab can send
`POST /api/button` at any time, so firmware must enforce its own business
rules and asynchronous-work availability in the handler/state machine.

Firmware must keep both sides in parallel: guard the handler/state machine
against duplicate or unavailable work, and call `prsl_set_button` whenever
availability changes. The built-in per-button `running` guard covers only the
synchronous handler call; for work that continues asynchronously, disable the
button explicitly before returning and re-enable it when the work finishes.

The page waits for pending field applies to settle before invoking a button
that may read them. A handler can read the current applied values, including
unsaved values, through the normal getters; pressing a button does not save
them or clear dirty. Buttons never make fields persistent or reload them on
their own: use the normal Save and Reset flow (`on_save`/`on_reset`) for that.
Report later progress/failure through `prsl_set_button`, option updates, or
`prsl_message`.

If an application deliberately makes a button persist values (for example a
“save and restart” action), it takes responsibility for matching Parasol's
data model: reuse the normal validation and persistence path, settle pending
values, clear dirty only after every dirty value was saved, and leave dirty set
on failure or partial saving. Prefer the normal Save control unless a custom
path is clearly needed; see
[the behavior reference](docs/reference/behavior.md). Buttons are independent
of uploads; check `prsl_is_uploading()` if the application needs to disable
one during an upload.

---

## Callbacks

Callback definitions live with the feature they belong to:

| Callback | Where documented |
|---|---|
| Field `on_get` / `on_set` (`prsl_get_cb_t`, `prsl_set_cb_t`) | [Field options](#field-options) |
| Upload (`prsl_upload_cb_t`) | [File Upload](#file-upload) |
| Button (`prsl_button_cb_t`) | [Buttons](#buttons) |
| Save / Reset / Reboot | Below |

### Save

```c
/** @brief Persist current applied values; ESP_OK clears dirty and pushes. */
typedef esp_err_t (*prsl_save_cb_t)(void);
```

Registered with `prsl_init`; called by the Save action after every field
included in the Save request body has been accepted by its `on_set` callback.
Read current applied values with `prsl_get*` and persist them. The store is
locked during execution. Return `ESP_OK` to persist successfully: Parasol
clears dirty, pushes the settings update, and returns `200`. Any other result
returns `500 Save failed` and leaves dirty set. If an `on_set` rejects a field
in the Save body, `on_save` is not called and Save returns `400` with
`on_set rejected group.key`. Fields omitted from a partial Save body do not
have `on_set` called.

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
    return ESP_OK;
}
```

### Reset

```c
/** @brief Reload persisted values into the applied store for Reset. */
typedef esp_err_t (*prsl_reset_cb_t)(void);
```

Optional callback passed to `prsl_init`; called by the Reset action. Reload
persisted values into the applied store using `prsl_set_*` (or
`prsl_set_val`). Return `ESP_OK` on success: Parasol clears dirty, pushes the
settings update, and returns `200`; failure returns `500 Reset failed`. The
Reset control is shown when this callback is registered and the form is dirty
(or `always_show_save` is enabled). `prsl_reset()` is a separate library
function that calls each field's `on_get` callback directly and does not
invoke this callback.

```c
static esp_err_t on_reset(void) {
    nvs_handle_t h;
    if (nvs_open("parasol", NVS_READONLY, &h) != ESP_OK) return ESP_FAIL;
    char buf[64]; size_t len = sizeof(buf);
    if (nvs_get_str(h, "wifi.ssid", buf, &len) == ESP_OK)
        prsl_set_str("wifi.ssid", buf);
    nvs_close(h);
    return ESP_OK;
}
```

### Reboot

```c
/** @brief Perform cleanup and restart the device for Reboot. */
typedef esp_err_t (*prsl_reboot_cb_t)(void);
```

Optional callback passed to `prsl_init`; called by the Reboot action after
any confirmation flow. Perform cleanup and call `esp_restart()`; a successful
call normally never returns. Returning `ESP_OK` returns `200`, otherwise
`500 Reboot failed`. Reboot does not require `prsl_stop()`.

---

## Runtime value access

Typed setters update applied values without broadcasting; call `prsl_push()`
or `prsl_broadcast_status()` after batch updates. `prsl_set_val` stores a
typed value as-is and is the usual accept one-liner inside `on_set`.

```c
/** @brief Set a string field value without broadcasting. */
esp_err_t prsl_set_str(const char *path, const char *value);

/** @brief Set an integer field value without broadcasting. */
esp_err_t prsl_set_int(const char *path, int value);

/** @brief Set a float field value without broadcasting. */
esp_err_t prsl_set_float(const char *path, float value);

/** @brief Set a boolean field value without broadcasting. */
esp_err_t prsl_set_bool(const char *path, bool value);

/** @brief Set a field to JSON null without broadcasting. */
esp_err_t prsl_set_null(const char *path);

/** @brief Store a typed prsl_val_t as-is; does not broadcast or set dirty. */
esp_err_t prsl_set_val(const char *path, const prsl_val_t *value);
```

`prsl_get` returns a string pointer only for fields stored as strings; the
result is valid only until the next `prsl_get` call, so copy it if needed.
Use the strict typed getters for numbers and booleans. They return
`ESP_ERR_NOT_FOUND` for missing fields, type mismatches, or (for
`prsl_get_int`) numbers outside `int` range; they do not parse strings.

```c
/** @brief Get a string field; pointer valid until the next prsl_get call. */
const char *prsl_get(const char *path);

/** @brief Read a number field as int; fails outside int range. */
esp_err_t prsl_get_int(const char *path, int *out);

/** @brief Read a number field as float. */
esp_err_t prsl_get_float(const char *path, float *out);

/** @brief Read a boolean field. */
esp_err_t prsl_get_bool(const char *path, bool *out);
```

Values written with `prsl_set_*` do not set dirty or notify browsers. The
application owns dirty semantics and decides when to push; see
[the behavior reference](docs/reference/behavior.md).

---

## Push and broadcast

```c
/** @brief Push the full settings snapshot to all connected clients. */
esp_err_t prsl_push(void);

/** @brief Broadcast only is_status fields to connected clients. */
esp_err_t prsl_broadcast_status(void);
```

`prsl_push` serializes all settings groups (fields plus buttons) and
broadcasts a settings payload to every connected WebSocket client.
`prsl_broadcast_status` sends only `is_status` fields as a `status` payload.
Both return `ESP_OK` after attempting to send.

```c
/** @brief Severity for prsl_message(). */
typedef enum {
    PRSL_MSG_INFO,
    PRSL_MSG_WARNING,
    PRSL_MSG_ERROR
} prsl_msg_level_t;

/** @brief Broadcast a transient user-facing message; max PRSL_MSG_MAX bytes. */
esp_err_t prsl_message(prsl_msg_level_t level, const char *message);

/** @brief Close every connected WebSocket client. */
esp_err_t prsl_disconnect_clients(void);
```

`prsl_msg_level_t` is `PRSL_MSG_INFO`, `PRSL_MSG_WARNING`, or `PRSL_MSG_ERROR`;
`PRSL_MSG_MAX` is the maximum message length (512 bytes). `prsl_message`
broadcasts a transient message (not stored, no ack, no dirty effect) and
returns `ESP_ERR_INVALID_ARG` for `NULL`/too-long text,
`ESP_ERR_INVALID_STATE` before the WebSocket starts, or `ESP_ERR_NO_MEM` when
the frame cannot be built. It is safe from callbacks and normal application
tasks after `prsl_start`.

`prsl_disconnect_clients` closes every connected WebSocket client so an old
session cannot keep sending actions after logout/replacement. It returns
`ESP_OK`, or `ESP_ERR_INVALID_STATE` when the WebSocket is not started; the
wire format is unchanged and clients reconnect.

---

## Dirty state

```c
/** @brief Set the developer-owned dirty flag. */
void prsl_set_dirty(bool dirty);

/** @brief Return whether unsaved changes are marked dirty. */
bool prsl_is_dirty(void);
```

The dirty flag is developer-driven: set it true when applied values diverge
from persisted values (typically inside `on_set` or after an external change).
Parasol clears it after a successful Save or Reset, and `prsl_reset` also
clears it while reloading values. If firmware never sets dirty true, Save does
not appear unless `always_show_save` is enabled. The full flow and custom-save
rules are in [the behavior reference](docs/reference/behavior.md).
