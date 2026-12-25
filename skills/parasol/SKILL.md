---
name: parasol
description: Use when adding, debugging, or upgrading a Parasol web settings UI in an ESP32 firmware project: installing or version-checking Parasol; fields, status fields, buttons, options, uploads, assets; missing Save button, dirty state stuck, Reset missing, upload 409, on_set rejection, or async button state.
---

# Parasol Integration

Operating guide for two modes:

- **Adopter (default):** integrating or changing Parasol in an existing ESP32
  firmware project.
- **Maintainer:** changing Parasol itself, only in the Parasol repository or a
  project-owned copy.

**Act on clear requests.** If Parasol is installed and the request is clear,
implement and build directly; do not stop for a design review. Ask only when a
genuine requirement or conflicting project constraint is unresolved.

## When NOT to use

- Not for a different settings UI library or a generic ESP32 task with no
  Parasol integration.
- Do not edit Parasol internals from a consuming project; use a project-owned
  copy (see below) or switch to the Parasol repository.
- If the installed version lacks a needed API, explain the limitation or
  upgrade path; do not invent an emulation that breaks Parasol's field/action
  model.

## Rules

| Area | Rule |
|---|---|
| Version authority | Read installed `library.json` and `include/prsl.h` before choosing APIs; stay within that version. Installed local docs/examples are authoritative; fall back only to the matching versioned GitHub tree. |
| Registration | Register every group before its fields/buttons and finish all registration before `prsl_init`. Check every return value; on failure, log the call/error and abort that registration path. Never continue with dependent controls after a failure. |
| Validation and persistence | Validate untrusted input on the device in `on_set`; accept or transform with `prsl_set_val`/typed setters, and persist in `on_save`. Disabled/hidden UI, `attrs`, and `accept` are not security boundaries. |
| Dirty and Save/Reset | Mark dirty when applied values differ from persisted values. Use the normal Save/Reset flow. Buttons never persist or reload values implicitly; custom button persistence must settle pending applies, reuse normal validation/persistence, and clear dirty only after every dirty value was saved. |
| Callbacks | Keep callbacks brief and non-blocking; put long work outside request callbacks and report progress through runtime state, messages, or updates. |
| C++ API shape | Use `static const` option/button structs; inline C99 compound literals are a non-standard C++ extension that strict toolchains reject. Read values with the getter matching their stored type (`prsl_get` for strings; typed getters for numbers/bools). |
| Buttons | Buttons are one-shot triggers whose actions may be asynchronous; they have no stored value and no dirty/Save/Reset participation. Device state owns availability; guard handlers and update button state in parallel. |
| Passwords | `PRSL_PASSWORD` is write-only: `on_get` returns the real secret into the internal store, `on_set` receives a non-empty string or `PRSL_VAL_NULL` for clear, omitted/empty input keeps the secret without calling it, and firmware must keep the store synced with `prsl_set_*` so `set` is accurate. Never log or echo the password. |
| Uploads | Use `prsl_add_file_field` for `PRSL_FILE`, not `prsl_add_field`; treat uploads as untrusted device input (see Uploads). |
| Runtime options | `prsl_set_field_options` targets select/radio fields in settings or status, and editable settings text suggestions; never status text fields. Replacing options never changes a field value or dirty state. |
| Shutdown | Call `prsl_stop()` only from the main task at a quiet moment, never from a library callback. It is not a reboot step. |
| Dependencies | Normal Arduino-ESP32 setup lists only the maintained `esp32async/ESPAsyncWebServer` fork; do not add cJSON or AsyncTCP separately. ESP-IDF/CMake requires `cJSON`. |

## Installing Parasol

Resolve a concrete version tag before editing build files: use the version the
user requested or the project already pins; otherwise pick a published release
tag or ask which release to pin. Never install `main` or leave a placeholder.
The example below pins `v0.12.0`; substitute the tag you resolved. When working
in the Parasol repository, `library.json` gives the current version.

- **PlatformIO:** add the versioned release tarball (recommended) or git tag
  to `lib_deps`, keeping only the maintained `esp32async/ESPAsyncWebServer`
  fork alongside it:

  ```ini
  lib_deps =
      esp32async/ESPAsyncWebServer@^3.12.0
      https://github.com/speendo/parasol/releases/download/v0.12.0/parasol-v0.12.0.tar.gz
  ```

- **Arduino IDE:** install the maintained `esp32async/ESPAsyncWebServer` fork
  and add Parasol as a library; `cJSON` comes from the Arduino-ESP32 core.
  Follow the release README for current Arduino IDE limitations.
- **ESP-IDF/CMake:** extract the same pinned release tarball (or clone the
  tag) into a project-owned `components/parasol/`; provide
  `esp32async/ESPAsyncWebServer` as a component. `CMakeLists.txt` already
  declares `REQUIRES cJSON`, and `cmake/generate_assets.cmake` generates assets
  in the build tree.

Default committed assets work without generation.

## Consuming project vs maintaining Parasol

Never customize inside `.pio/libdeps/`, `managed_components/`, or package
caches; updates overwrite them.

**In a consuming project:** copy the exact release source into project-owned
storage (for example `lib/parasol/` for PlatformIO, `components/parasol/` for
ESP-IDF, or your own fork) and point the build at that copy. Edit
`parasol_config.json`, `index.html`, or client inputs in
that project-owned copy and regenerate there—do not edit generated
`prsl_assets.*` by hand. For PlatformIO, run
`python3 lib/parasol/scripts/generate_assets.py`; ESP-IDF CMake reads
`parasol_config.json` from the project root (`${CMAKE_SOURCE_DIR}`) and
generates into the build directory. Commit the project-owned copy and
regenerated assets, and reapply local changes when upgrading.

**In the Parasol repository:** edit the inputs in the repo, then run
`npm run build` (minifies JavaScript and regenerates assets) or
`python3 scripts/generate_assets.py`; commit `src/prsl_assets.c` and
`src/prsl_assets.h`. ESP-IDF generates into the build directory.

## Minimal integration skeleton

Arduino-ESP32 example; ESP-IDF uses `nvs_*` equivalently. It shows the canonical
load → validate/accept → dirty → save/reset flow and stops registration at the
first failure.

```cpp
#include "prsl.h"
#include "ESPAsyncWebServer.h"
#include "Preferences.h"
#include <nvs_flash.h>
#include <string.h>

static AsyncWebServer server(80);
static Preferences prefs;
static char saved_name[33] = "device";
static char load_buf[33];

static bool step(esp_err_t err, const char *what) {
    if (err == ESP_OK) return true;
    Serial.printf("%s failed: %s\n", what, esp_err_to_name(err));
    return false;
}

static const char *load_name(void) {
    if (prefs.getString("name", load_buf, sizeof(load_buf)) == 0)
        strcpy(load_buf, saved_name);
    strcpy(saved_name, load_buf);
    return load_buf;
}

static esp_err_t on_name_set(const char *group, const char *key,
                             const prsl_val_t *v) {
    (void)group; (void)key;
    if (v->kind != PRSL_VAL_STRING || !v->u.str || !v->u.str[0] ||
        strlen(v->u.str) > 32) return ESP_ERR_INVALID_ARG;
    if (prsl_set_val("system.name", v) != ESP_OK) return ESP_FAIL;
    /* One field only: multi-field apps must recompute dirty over all fields. */
    prsl_set_dirty(strcmp(v->u.str, saved_name) != 0);
    return ESP_OK;
}

static esp_err_t on_save(void) {
    const char *v = prsl_get("system.name");
    if (!v || strlen(v) > 32 || !prefs.putString("name", v)) return ESP_FAIL;
    strcpy(saved_name, v);
    return ESP_OK;
}

static esp_err_t on_reset(void) {
    return prsl_set_str("system.name", load_name());
}

static const prsl_field_opts_t name_opts = {
    .on_get = load_name,
    .on_set = on_name_set,
    .help   = "Device name (1-32 characters)",
};

void setup() {
    if (nvs_flash_init() != ESP_OK || !prefs.begin("parasol", false)) {
        Serial.println("storage init failed");
        return;
    }
    load_name();
    if (!step(prsl_add_group("system", "System"), "group") ||
        !step(prsl_add_field(PRSL_TEXT, "system", "name", "Name", &name_opts), "field") ||
        !step(prsl_init(&server, on_save, on_reset, NULL), "init") ||
        !step(prsl_start(), "start")) return;
}

void loop() {}
```

## Reference map

`API_REFERENCE.md` is the main entry point for nearly every Parasol task. Start
there for lifecycle, groups, fields, buttons, callbacks, uploads, runtime
values, and dirty state; then follow only the links relevant to the current
task. Use the installed package's local copies. If local docs are missing, use
the matching tagged GitHub tree, never `main`.

Read `include/prsl.h` for normal integration. You do not need to read the
implementation `.c`/`.cpp` files; read the docs and examples first, and inspect
implementation source only when debugging a suspected library behaviour or
verifying an undocumented detail.

| Task / question | Start with | Then / example |
|---|---|---|
| New to Parasol; add the first UI | `API_REFERENCE.md` Boilerplate + Lifecycle | `docs/guides/quick-start.md`, `examples/basic/main.c` |
| Choose/register fields, buttons, options; callback signatures/errors | `API_REFERENCE.md` Fields, Buttons, Callbacks | `docs/reference/behavior.md` for semantics |
| Ownership, apply/ack, dirty/Save/Reset, async actions | `docs/reference/behavior.md` | `API_REFERENCE.md` Lifecycle/Callbacks, `WS_PROTOCOL.md` |
| Wi-Fi scan/Save/Join and manual SSID fallback | `API_REFERENCE.md` Buttons + Replaceable options | `examples/wifi/README.md` + `examples/wifi/src/main.cpp` |
| LED, status rows, files, messages, demo patterns | `API_REFERENCE.md` | `examples/demo/README.md` + `examples/demo/src/main.cpp` |
| Uploads and device-side content checks | `API_REFERENCE.md` File Upload | `examples/upload/main.c`, `WS_PROTOCOL.md` |
| Guarded/authenticated UI and its limitations | `examples/secure/README.md` | `README.md` security caveats |
| Custom clients or debugging wire traffic | `WS_PROTOCOL.md` | `docs/reference/field-format.md`, `API_REFERENCE.md` |
| Title/logo/colors/timeout/asset generation | `docs/reference/configuration.md` | `README.md` Installing on ESP32 |
| Installing, dependencies, platform notes | `README.md` Installing on ESP32 | `docs/reference/configuration.md` |

## Inspect first

Before editing, determine:

- **Installed Parasol and version:** find the package (`lib_deps`, `lib/`,
  `.pio/libdeps/`, `components/`, or a vendored directory) and read its
  `library.json` and `include/prsl.h`.
- **Reference:** use the Reference map above and installed local copies; do
  not recommend APIs absent from the installed header/version.
- **Project shape:** build system (PlatformIO, Arduino, ESP-IDF), board and
  pins, existing web server and routes, auth/proxy setup, Wi-Fi mode, storage
  (NVS/LittleFS), and any existing UI or OTA/upload paths.
- **Existing conventions:** follow the project's callback, logging, NVS, and
  task style; keep the integration small and consistent with its current
  `AsyncWebServer`.

## Lifecycle and callbacks

- Register groups before their fields/buttons; keys are unique across fields
  and buttons within a group and must not contain dots. Group IDs must not start
  with `_`.
- `prsl_init` loads initial values and wires HTTP routes and embedded assets.
  `prsl_start` attaches the `/api/events` WebSocket endpoint and starts the
  server.
- `on_get` runs in the caller's task during init/reset. `on_set`, upload
  callbacks, Save/Reset/Reboot callbacks, and button `on_press` run in the
  HTTP/AsyncTCP request context.

## Ownership, dirty, Save, and Reset

Keep three layers distinct:

- **Browser draft:** what the user edits; the browser renders and sends it.
- **Device applied value:** what firmware accepts into the device store via
  `on_set`.
- **Persisted value:** what `on_save` wrote to NVS/other storage; loaded via
  `on_get` or a Reset callback.

- `on_set` receives a typed `prsl_val_t` (`PRSL_VAL_STRING`,
  `PRSL_VAL_NUMBER`, `PRSL_VAL_BOOL`, `PRSL_VAL_NULL`). The pointer is valid
  only during the callback. Accept by writing back with `prsl_set_val` or a
  typed setter; discard by writing nothing; return non-`ESP_OK` to reject and
  abort the batch (`400`). `on_set` should be idempotent.
- Mark `prsl_set_dirty(true)` when applied values differ from persisted values
  (normally in `on_set`). If it is never set, Save does not appear unless
  `always_show_save` is configured.
- Save sends changed/pending fields; the device runs included `on_set`s and
  calls `on_save` only if they all accept. An `on_set` rejection returns `400`;
  `on_save` failure returns `500` and keeps dirty. `on_save` reads the applied
  values and returns `ESP_OK` only after persistence succeeds.
- The UI Reset button is shown only when `on_reset` was registered (non-NULL)
  and the form is dirty (or `always_show_save` is enabled). `on_reset` must
  reload persisted values into the applied store. If `on_reset` is `NULL`,
  Reset never appears.
- `prsl_reset()` is a separate firmware-initiated helper: it reruns every
  `on_get` (including status fields), clears dirty, pushes settings only, and
  does not broadcast updated status until `prsl_broadcast_status()`.
- Buttons can read current applied values, including unsaved values; pressing a
  button does not save them or clear dirty.

## Passwords

- `PRSL_PASSWORD` fields are write-only end to end. The store keeps the real
  secret internally for `prsl_get()`/`on_save`; `on_get` returns that real
  secret at init/reset. Settings, status, sync, pushes/reconnect, and ack
  payloads carry only `"set": true|false` and never `"value"`; ack `d` is the
  boolean set state, not secret equality.
- `on_set` receives `PRSL_VAL_STRING` for a non-empty replacement or
  `PRSL_VAL_NULL` for an explicit clear (`"value": null`). Omitted field,
  missing `value`, or empty string keeps the stored secret and does not call
  `on_set`; any other JSON type rejects the field/batch. Keep the library
  store synced via `prsl_set_str`/`prsl_set_val` in `on_set` (or `on_get`),
  because `set` is derived from the store.
- `clear_disabled = true` in field opts hides the Clear control for editable
  settings fields only; it is presentation only and does not block a direct
  `value: null` call. Reject `PRSL_VAL_NULL` in `on_set` to forbid clears.
  Status passwords are write-only too and never render Clear.
- The browser shows a stored secret as `•` (U+2022) bullets: positive-integer
  `attrs.minlength` or 8, capped at 256. An untouched mask is valid even if
  `pattern`/`minlength`/`maxlength` cannot match it; constraints apply only to
  typed replacements. A password equal to that exact mask string is reserved
  and unsupported. Clear discards a draft, waits for in-flight password work,
  then sends `null`; Save waits for password applies, omits password fields
  from its body, and aborts on rejection/unresolved recovery.
- Write-only does not add TLS, authentication, or storage encryption: a secret
  still crosses plain HTTP on set/clear, NVS/RAM is not encrypted or zeroized
  when replaced, and recovery/sync can only confirm set/unset, not secret
  equality. Never log or echo the stored password on serial or elsewhere.
- Cross-origin hardening is built in: mutating JSON POST routes require
  `Content-Type: application/json` (`415` otherwise), no CORS/`OPTIONS` support
  is added, and `/api/events` rejects a present foreign `Origin` with `403`
  (missing `Origin` is allowed for non-browser clients; `Origin: null` is
  rejected). These are mitigations, not auth: DNS rebinding remains possible
  and a proxy must preserve the external `Host`.

## Buttons and asynchronous work

- `on_press` starts work and returns promptly. Enable/disable the button with
  `prsl_set_button`, update label/help as progress changes, and use
  `prsl_message` or option updates for feedback.
- Disabled or currently executing buttons return `409` even if a stale or
  modified page shows otherwise. The page's enabled attribute is only a view,
  and `enabled: true` is not authorisation. Guard the handler/state machine
  against duplicate or unavailable work and update the button in parallel.
- The built-in `running` guard covers only the synchronous handler call. For
  asynchronous work, disable the button explicitly before returning and
  re-enable it when done.
- Buttons are not globally locked during uploads. If a button must wait for an
  upload, check `prsl_is_uploading()` in the handler and disable it with
  `prsl_set_button` as needed.

## Replaceable options and text suggestions

- `prsl_set_field_options` copies strings, rejects duplicate/invalid updates
  atomically (leaving the previous list intact), and never changes the field
  value or marks dirty.
- It preserves drafts/selections by value; a removed selection stays displayed
  until changed. Status values remain device-authoritative.
- Text suggestions update the existing accessible list without turning the
  input into a fixed selector; manual entry must always work even when
  suggestions are empty or absent.

## Uploads and security

- File fields use `prsl_add_file_field` with `META → CHUNK* → END/ABORT`.
  Treat `u->name` and all uploaded content as untrusted; validate actual
  content in `on_upload`. Stage in temporary storage or validate the complete
  stream before replacing an existing file, and commit only on `END`.
  `max_size` and `accept` are device policy checks on declared metadata, not
  content/security guarantees.
- Only one upload runs at a time; Save/Reset/Reboot/other uploads get `409`.
  `prsl_is_uploading()` exposes this to firmware. Buttons are independent of
  uploads; see Buttons above for the application check.
- Parasol adds no authentication. The UI and API are unauthenticated unless the
  application gates them. Point users to `examples/secure/README.md` for a
  cookie-based guard and explain the HTTP/TLS proxy limitations; do not claim
  the library secures credentials or uploads. Password fields are write-only
  (see Passwords above), but plain HTTP/TLS, no-auth, storage, and cross-origin
  limits still apply; never log or echo stored secrets.

## Build and verification

- Build with the project's normal command (for example `pio run`) and verify
  actual flows: initial load, edit/apply, dirty Save/Reset, rejection paths,
  status updates, uploads, and async/button states. If UI markup or CSS
  changed, also check normal and narrow/theme layouts. Report the exact result;
  never claim success without running it.
