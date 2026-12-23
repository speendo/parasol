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
#include "prsl.h"
#include "ESPAsyncWebServer.h"

static esp_err_t on_save(void) {
    return ESP_OK;
}

void setup_ui(AsyncWebServer *server) {
    prsl_add_group("system", "System");
    prsl_add_field(PRSL_TEXT, "system", "name", "Name", NULL);

    prsl_init(server, on_save, NULL, NULL);
    prsl_start();
}
```

For a complete NVS-backed sketch, see
[`examples/basic/main.c`](examples/basic/main.c) and the
[quick-start walkthrough](docs/guides/quick-start.md). Runtime behavior is
described in [the behavior reference](docs/reference/behavior.md).

---

## Lifecycle

### Initialization and start

```c
esp_err_t prsl_init(AsyncWebServer *server, prsl_save_cb_t on_save,
                    prsl_reset_cb_t on_reset, prsl_reboot_cb_t on_reboot);

esp_err_t prsl_start(void);
```

`prsl_init` snapshots the registered controls, loads initial values via
`on_get`, wires the HTTP routes and WebSocket endpoint, and serves the embedded
assets. `on_save`, `on_reset`, and `on_reboot` may be `NULL`; a `NULL` reset or
reboot callback hides that action. `server` must be initialized by the caller.
Call `prsl_init` once after all registration and then call `prsl_start` to
begin serving. `prsl_start` returns `ESP_ERR_INVALID_STATE` if the library is
not initialized or has already started.

The routes wired by `prsl_init` are `/api/settings/save`,
`/api/settings/reset`, `/api/system/reboot`, `/api/button`, the upload
endpoints, and `/api/events` (WebSocket). Details of their payloads are in
[`WS_PROTOCOL.md`](WS_PROTOCOL.md).

### Reload persisted values

```c
esp_err_t prsl_reset(void);
```

`prsl_reset` calls every field's `on_get` callback again, replaces the applied
values with the returned values, and pushes a settings update to connected
clients. It does not invoke the `on_reset` callback. It returns
`ESP_ERR_INVALID_STATE` when the library is not initialized or an upload is in
progress.

### Shutdown

```c
esp_err_t prsl_stop(void);
```

`prsl_stop` is a shutdown call, not a reboot step. Call it from the main task
(`setup()`/`loop()`) at a quiet moment, when no request is in progress. Never
call it from `on_save`, `on_reset`, `on_reboot`, `on_upload`, or `on_press`;
those callbacks run inside requests whose state teardown needs.

Rebooting does not require `prsl_stop`: do pre-reboot cleanup in `on_reboot`
and call `esp_restart()`. For an orderly shutdown, set a flag in `on_reboot`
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
bool prsl_has_reset(void);
bool prsl_has_reboot(void);
```

Return whether a non-`NULL` reset or reboot callback was registered with
`prsl_init`. The Reset and Reboot controls use these checks.

---

## Groups

Groups are top-level sections rendered as accordion panels. The group ID is
used as the JSON key and DOM prefix.

```c
esp_err_t prsl_add_group(const char *group_id, const char *label);
```

`group_id` must be unique and must not start with `_`; the `_` namespace is
reserved for protocol meta fields such as `_meta`. `label == NULL` auto-derives
a display label from the ID (camelCase/snake_case splitting, title-cased).
Register a group before its fields and buttons; registering into an unknown
group returns `ESP_ERR_NOT_FOUND`.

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
| `PRSL_TEXT` | `<input type="text">` | Editable settings text can carry suggestions |
| `PRSL_NUMBER` | `<input type="number">` | Stored as a JSON number |
| `PRSL_PASSWORD` | `<input type="password">` | Masked in the browser; transmitted normally |
| `PRSL_EMAIL` | `<input type="email">` | Browser validates email format |
| `PRSL_TEL` | `<input type="tel">` | |
| `PRSL_URL` | `<input type="url">` | Browser validates URL format |
| `PRSL_COLOR` | `<input type="color">` | Hex string, e.g. `"#ff0000"` |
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

### Field options

```c
typedef struct {
    prsl_val_kind_t kind;
    union {
        const char *str;   /* PRSL_VAL_STRING */
        double      num;   /* PRSL_VAL_NUMBER */
        bool        b;     /* PRSL_VAL_BOOL */
    } u;
} prsl_val_t;

typedef const char *(*prsl_get_cb_t)(void);
typedef esp_err_t (*prsl_set_cb_t)(const char *group_id, const char *key,
                                   const prsl_val_t *value);

typedef struct {
    bool           is_status;
    prsl_get_cb_t  on_get;
    prsl_set_cb_t  on_set;
    const char    *help;
    const char    *attrs;
} prsl_field_opts_t;
```

| Field | Description |
|---|---|
| `is_status` | `true` renders a read-only status field; default `false`. |
| `on_get` | Called once per field at init (and by `prsl_reset`) to load a persisted string value. `NULL` starts empty; for `PRSL_CHECKBOX`, `NULL` means indeterminate. |
| `on_set` | Called on value changes and on Save with a typed `prsl_val_t`. `NULL` auto-accepts. The callback owns persistence: accept by writing back with `prsl_set_val`/`prsl_set_*` (possibly after transforming), or write nothing to discard. Return anything other than `ESP_OK` to reject. |
| `help` | Helper text shown below the field; `NULL` means none. |
| `attrs` | JSON string of extra HTML attributes; see [Attrs format](#attrs-format). |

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
`minlength`, `pattern`, `step`, `placeholder`, and `autocomplete`. These are
browser validation/presentation hints, not security boundaries; validate
untrusted values on the device.

### Simple fields

```c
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
    {"master", "Master"},
    {"slave",  "Slave"},
};
prsl_add_field_opts(PRSL_RADIO, "cluster", "role", "Role",
    role_opts, 2, NULL);
```

### Replaceable options and text suggestions

```c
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

---

## File Upload

A file field streams a selected file to a firmware callback in chunks.
Parasol owns transport, limits, and browser UI; firmware owns storage,
content validation, commit/rollback, and dirty semantics. File fields are
settings-only and their value is a read-only **file label** string.

```c
typedef enum {
    PRSL_UPLOAD_META,   /* metadata only, once before any CHUNK */
    PRSL_UPLOAD_CHUNK,  /* data bytes; zero or more */
    PRSL_UPLOAD_END,    /* body complete; commit here; once */
    PRSL_UPLOAD_ABORT   /* client gone / timeout / prsl_stop; cleanup */
} prsl_upload_event_t;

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

typedef esp_err_t (*prsl_upload_cb_t)(prsl_upload_t *u);

typedef struct {
    prsl_get_cb_t    on_get;
    prsl_upload_cb_t on_upload;
    const char      *accept;
    size_t           max_size;
    uint32_t         idle_timeout_ms;
    const char      *help;
    const char      *attrs;
} prsl_file_opts_t;

esp_err_t prsl_add_file_field(const char *group_id, const char *key,
                              const char *label, const prsl_file_opts_t *opts);
bool prsl_is_uploading(void);
```

`on_upload` is required; `opts->on_get` loads the current file label like any
other field value. `max_size == 0` means no limit; empty files are always
rejected. `idle_timeout_ms == 0` uses the 30,000 ms default and is device-only
(never sent to the browser). `accept` is an advisory HTML picker filter, not a
security boundary; content checks belong in `on_upload`. `attrs` is
presentation-only; keep `accept`/`max_size`/`idle_timeout_ms` in their typed
fields. `prsl_add_field(PRSL_FILE, ...)` returns `ESP_ERR_INVALID_ARG`; always
use `prsl_add_file_field`.

The callback runs in the AsyncTCP task and must return promptly (a blocking
callback also blocks teardown). `META` is metadata-only, `CHUNK` may occur zero
or more times, then `END` or `ABORT`. `data` is valid only during `CHUNK`;
`name`, `size`, and `mime` are valid on every event. Returning non-`ESP_OK`
from `META`/`CHUNK`/`END` rejects the upload; write a reason to `u->err` and
optionally set `u->status` (clamped 400–599; defaults 400 for META/CHUNK and
500 for END). `ABORT` is guaranteed exactly once for every upload that reached
`META`, unless `END` succeeded, and is the cleanup signal; its return/status
are ignored.

The uploaded name must be a non-empty basename, at most 127 bytes after URL
decoding, with no `/`, `\`, control characters, `.` or `..`. The browser
preflight is advisory and the device re-checks all names, sizes, and limits.
The HTTP endpoints and status codes are documented in
[`WS_PROTOCOL.md`](WS_PROTOCOL.md); see
[`examples/upload/main.c`](examples/upload/main.c) for a complete example and
[the behavior reference](docs/reference/behavior.md) for teardown/upload
interactions.

`prsl_is_uploading()` returns true while any upload is active. Save, Reset,
Reboot, and another upload are rejected with `409` during an upload; buttons
are not globally locked, so the application decides whether a button should
check this and stay disabled.

---

## Buttons

A button is a one-shot, server-owned control attached to a group. It has no
value and never participates in value apply, dirty state, Save, Reset, status,
or sync. Buttons and fields share registration order within a group, so a
button may appear between fields without a position argument. A group may
contain only buttons and still render.

### Registration

```c
typedef enum {
    PRSL_BUTTON_PRIMARY = 0,
    PRSL_BUTTON_SECONDARY,
    PRSL_BUTTON_CONTRAST
} prsl_button_variant_t;

typedef esp_err_t (*prsl_button_cb_t)(void);

typedef struct {
    prsl_button_cb_t on_press;
    const char *help;
    prsl_button_variant_t variant;
    bool outline;
    bool disabled;
} prsl_button_opts_t;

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
typedef struct {
    const char *label;
    const char *help;
    prsl_button_variant_t variant;
    bool outline;
    bool enabled;
} prsl_button_state_t;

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
and disabled or currently executing buttons `409 Button unavailable`. A
second tab or raw client therefore cannot start a duplicate scan/action just
because its page still shows the button as enabled.

The page waits for pending field applies to settle before invoking a button
that may read them. A handler can read the current applied values, including
unsaved values, through the normal getters; pressing a button does not save or
clear dirty by default. Report later progress/failure through
`prsl_set_button`, option updates, or `prsl_message`. A custom handler that
chooses to persist values must reuse the normal validation/persistence path,
settle pending values, and clear dirty only after all dirty values were saved
(see [the behavior reference](docs/reference/behavior.md)). Buttons are
independent of uploads; check `prsl_is_uploading()` if the application needs
to disable one during an upload.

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
typedef esp_err_t (*prsl_save_cb_t)(void);
```

Registered with `prsl_init`; called by the Save action after all field
`on_set` callbacks have accepted their values. Read current applied values
with `prsl_get*` and persist them. The store is locked during execution.
Return `ESP_OK` to persist successfully: Parasol clears dirty, pushes the
settings update, and returns `200`. Any other result returns `500 Save failed`
and leaves dirty set.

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
typedef esp_err_t (*prsl_reset_cb_t)(void);
```

Optional callback passed to `prsl_init`; called by the Reset action. Reload
persisted values into the applied store using `prsl_set_*` (or
`prsl_set_val`). Return `ESP_OK` on success: Parasol clears dirty, pushes the
settings update, and returns `200`; failure returns `500 Reset failed`.
`prsl_reset()` is a separate library function that calls each field's
`on_get` callback directly and does not invoke this callback.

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
esp_err_t prsl_set_str(const char *path, const char *value);
esp_err_t prsl_set_int(const char *path, int value);
esp_err_t prsl_set_float(const char *path, float value);
esp_err_t prsl_set_bool(const char *path, bool value);
esp_err_t prsl_set_null(const char *path);
esp_err_t prsl_set_val(const char *path, const prsl_val_t *value);
```

`prsl_get` returns a string pointer only for fields stored as strings; the
result is valid only until the next `prsl_get` call, so copy it if needed.
Use the strict typed getters for numbers and booleans. They return
`ESP_ERR_NOT_FOUND` for missing fields, type mismatches, or (for
`prsl_get_int`) numbers outside `int` range; they do not parse strings.

```c
const char *prsl_get(const char *path);
esp_err_t prsl_get_int(const char *path, int *out);
esp_err_t prsl_get_float(const char *path, float *out);
esp_err_t prsl_get_bool(const char *path, bool *out);
```

Values written with `prsl_set_*` do not set dirty or notify browsers. The
application owns dirty semantics and decides when to push; see
[the behavior reference](docs/reference/behavior.md).

---

## Push and broadcast

```c
esp_err_t prsl_push(void);
esp_err_t prsl_broadcast_status(void);
```

`prsl_push` serializes all settings groups (fields plus buttons) and
broadcasts a settings payload to every connected WebSocket client.
`prsl_broadcast_status` sends only `is_status` fields as a `status` payload.
Both return `ESP_OK` after attempting to send.

```c
esp_err_t prsl_message(prsl_msg_level_t level, const char *message);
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
void prsl_set_dirty(bool dirty);
bool prsl_is_dirty(void);
```

The dirty flag is developer-driven: set it true when applied values diverge
from persisted values (typically inside `on_set` or after an external change).
Parasol clears it after a successful Save or Reset, and `prsl_reset` also
clears it while reloading values. If firmware never sets dirty true, Save does
not appear unless `always_show_save` is enabled. The full flow and custom-save
rules are in [the behavior reference](docs/reference/behavior.md).
