---
name: parasol
description: Use when adding or changing a Parasol web settings UI in an ESP32 firmware project: choosing fields or buttons, wiring callbacks and persistence, handling dirty/save/reset flows, replaceable options or text suggestions, file uploads, asset generation, or checking compatibility with the installed Parasol version.
---

# Parasol Integration

Operating guide for integrating Parasol into an ESP32 firmware project where
Parasol has already been chosen. The installed package's local reference is
authoritative; do not copy API definitions from memory.

## Quick rules

**Always do**

- Read the installed `library.json` and `include/prsl.h` before choosing APIs;
  stay within the installed version.
- Inspect build system, board, server/routes, Wi-Fi mode, storage, and project
  conventions before editing.
- Register groups before fields/buttons and finish all registration before
  `prsl_init`; check API return values.
- Validate untrusted input on the device, accept/transform it in `on_set`, and
  persist in `on_save`.
- Mark dirty when applied values differ from persisted values, and read values
  with the getter matching their stored type (`prsl_get` for strings, typed
  getters for numbers/bools).
- Keep callbacks brief; put long work outside request callbacks and report
  progress through state, messages, or updates.
- Guard actions and update button availability in parallel; build and verify
  actual user flows.

**Never do**

- Use APIs absent from the installed header/version, or copy signatures from
  memory or newer docs.
- Emulate a missing API/feature with a workaround that breaks Parasol's
  field/action model; explain the version limitation or upgrade path instead.
- Call `prsl_stop()` from a library callback.
- Treat disabled/hidden UI, `attrs`, or `accept` as security boundaries.
- Let buttons persist/reload values implicitly, or let option updates change a
  field's value or dirty state.
- Use inline C99 compound-literal option structs in C++.
- Hand-edit generated assets.

**Only**

- Use `prsl_add_file_field` for `PRSL_FILE`; use `prsl_add_button` only for
  one-shot actions.
- Use `prsl_set_field_options` only on select/radio fields or editable settings
  text suggestions; never on status text fields.
- Call `prsl_stop()` only from the main task (`setup()`/`loop()`) at a quiet
  moment.
- Use `prsl_reset()` only for firmware-initiated reloads; the UI Reset button
  calls `on_reset`.

**Prefer**

- The normal Save/Reset flow over custom persistence inside buttons.
- The installed package's local references/examples over online docs.
- Existing project conventions, minimal integration, and `static const` option
  structs.

**Avoid**

- Faking actions with settings fields.
- Blocking request callbacks.
- Duplicating API definitions or rewriting Parasol/client internals unless the
  task requires it.
- Adding libraries/dependencies beyond the maintained ESPAsyncWebServer fork.

## Installing Parasol

If Parasol is not installed yet, follow the installed package's `README.md`
section **Installing on ESP32** for the exact current version:

- **PlatformIO:** add the versioned release tarball (recommended) or git tag to
  `lib_deps`, for example
  `https://github.com/speendo/parasol/releases/download/v<version>/parasol-v<version>.tar.gz`
  or `https://github.com/speendo/parasol.git#v<version>`. List only the
  maintained `esp32async/ESPAsyncWebServer` fork; do not add cJSON or AsyncTCP
  separately in the normal Arduino-ESP32 setup.
- **Arduino IDE:** install the maintained `esp32async/ESPAsyncWebServer` fork
  and add Parasol as a library; cJSON comes from the Arduino-ESP32 core. Follow
  the README for current Arduino IDE limitations.
- **ESP-IDF/CMake:** add Parasol and its `cJSON` requirement as described in
  `README.md`; `cmake/generate_assets.cmake` generates assets in the build tree.
- After installing, read the installed `library.json` version and
  `include/prsl.h` before writing code. Default committed assets work without
  generation; regenerate only after changing `parasol_config.json`,
  `index.html`, or client files.

## Reference map

`API_REFERENCE.md` is the main entry point for nearly every Parasol task. Start
there for the library's lifecycle, groups, fields, buttons, callbacks, uploads,
runtime values, and dirty state; then follow only the links relevant to the
current task. The installed package's local files are authoritative. If local
docs are missing, use the matching versioned GitHub tree
(`https://github.com/speendo/parasol/tree/v<version>/...`), never `main`.

You should not need to read the source files for normal integration. Use the
docs and examples below first; inspect source or tests only when debugging a
suspected library behaviour or verifying an undocumented detail.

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
  `library.json` and `include/prsl.h`. Read those before advising on APIs.
- **Relevant reference:** use the "When to read what" table above and the
  installed package's local copies. Do not recommend APIs, fields, callbacks,
  or wire messages absent from the installed header/version.
- **Project shape:** build system (PlatformIO, Arduino, ESP-IDF), board and
  pins, existing web server and routes, auth/proxy setup, Wi-Fi mode, storage
  (NVS/LittleFS), and any existing UI or OTA/upload paths.
- **Existing conventions:** follow the project's callback, logging, NVS, and
  task style; keep the integration small and consistent with its current
  `AsyncWebServer`.

If the request is clear and Parasol is installed, proceed with the work rather
than stopping for a redesign; ask only when a genuine requirement or
conflicting project constraint is unresolved.

## Choose controls

- Use a **field** for settings values (`one value`), including select/radio
  lists and file fields.
- Use a **status field** (`is_status = true`) for read-only telemetry.
- Use a **button** (`prsl_add_button`) for one-shot actions. Buttons have no
  value and never participate in dirty, Save, Reset, or value apply.
- Use **`PRSL_FILE` / `prsl_add_file_field`** for uploads; it is a field with
  its own upload transport lifecycle, not a button.
- A text-input dropdown is **`PRSL_TEXT` with `options` suggestions**; there
  is no separate combobox type. Select and radio use `prsl_add_field_opts`.
- Use `static const` options structs. Do not use inline C99 compound literals
  for option structs in C++ code.

## Registration and lifecycle

- Register every group before its fields/buttons. Keys are unique across
  fields and buttons within a group; keys must not contain dots.
- Finish all registration before `prsl_init`. A group with only buttons still
  renders.
- `prsl_init` loads initial values and wires HTTP routes and embedded assets.
  `prsl_start` attaches the `/api/events` WebSocket endpoint and starts the
  server. `prsl_stop` is a shutdown call from the main task, never from a
  library callback; it is useful for temporary setup/provisioning modes.
- Callback context: `on_get` runs in the caller's task during init/reset.
  `on_set`, upload callbacks, Save/Reset/Reboot callbacks, and button
  `on_press` run in the HTTP/AsyncTCP request context. Keep them brief and
  non-blocking; return promptly and report later progress through runtime
  updates or messages.

## Ownership, dirty, Save, and Reset

Keep the three layers distinct:

- **Browser draft:** what the user edits; the browser renders and sends it.
- **Device applied value:** what firmware accepts into the device store via
  `on_set`.
- **Persisted value:** what `on_save` wrote to NVS/other storage; loaded via
  `on_get` or a Reset callback.

Firmware must validate untrusted input and decide what is accepted, stored,
and enforced. Hidden/disabled UI controls are not security boundaries.

- `on_set` receives a typed `prsl_val_t` (`PRSL_VAL_STRING`,
  `PRSL_VAL_NUMBER`, `PRSL_VAL_BOOL`, `PRSL_VAL_NULL`). The pointer is valid
  only during the callback. Accept by writing back with `prsl_set_val` or a
  typed setter; discard by writing nothing; return non-`ESP_OK` to reject and
  abort the batch. `on_set` should be idempotent.
- Mark `prsl_set_dirty(true)` whenever applied values differ from persisted
  values (normally in `on_set`). If it is never set, Save does not appear
  unless `always_show_save` is configured.
- Save sends changed/pending fields; the device runs included `on_set`s and
  calls `on_save` only if they all accept. An `on_set` rejection returns
  `400`; `on_save` failure returns `500` and keeps dirty. `on_save` reads the
  applied values and returns `ESP_OK` only after persistence succeeds.
- The UI Reset button calls `on_reset`, which must reload persisted values
  into the applied store. It appears only when dirty (or
  `always_show_save`). `prsl_reset()` is a separate firmware-initiated helper:
  it reruns every `on_get` (including status fields), clears dirty, pushes
  settings only, and does not broadcast updated status until
  `prsl_broadcast_status()`.
- Buttons never persist or reload values themselves. Prefer the normal
  Save/Reset flow. A button that deliberately persists values must settle
  pending values, reuse normal validation/persistence, clear dirty only after
  every dirty value was saved, and leave dirty set on failure or partial
  saving.

## Buttons and asynchronous work

- `on_press` starts work and returns promptly. Enable/disable the button with
  `prsl_set_button`, update label/help as progress changes, and use
  `prsl_message` or option updates for feedback.
- Device state owns availability: disabled or currently executing buttons
  return `409` even if a stale or modified page shows otherwise. The page's
  enabled attribute is only a view, and `enabled: true` is not authorisation.
  Guard the handler/state machine against duplicate or unavailable work and
  update the button in parallel.
- The built-in `running` guard covers only the synchronous handler call. For
  asynchronous work, disable the button explicitly before returning and
  re-enable it when done.

## Replaceable options and text suggestions

- `prsl_set_field_options` replaces a select, radio, or editable text field's
  complete option list. It copies strings, rejects duplicates/invalid values
  atomically, and never changes the field value or marks dirty.
- It preserves drafts/selections by value; a removed selection stays displayed
  until changed. Status values remain device-authoritative.
- Text suggestions update the existing accessible list without turning the
  input into a fixed selector; manual entry must always work. Status text
  fields cannot have suggestions.

## Uploads and security

- File fields use `prsl_add_file_field` with `META → CHUNK* → END/ABORT`.
  Treat `u->name` and all uploaded content as untrusted; validate actual
  content in `on_upload`, using temporary storage and commit-on-`END` where
  appropriate. `max_size` and `accept` are device policy checks on declared
  metadata, not content/security guarantees.
- Only one upload runs at a time; Save/Reset/Reboot/other uploads get `409`.
  `prsl_is_uploading()` exposes this to firmware.
- Parasol adds no authentication. The UI and API are unauthenticated unless
  the application gates them. Point users to the secure example for a
  cookie-based guard and explain the HTTP/TLS proxy limitations; do not claim
  the library secures credentials or uploads.

## Build, assets, and verification

- Depend only on the maintained `esp32async/ESPAsyncWebServer` fork (do not
  add cJSON or AsyncTCP separately in the normal Arduino-ESP32 setup).
- Default committed assets work without generation. After changing
  `parasol_config.json`, `index.html`, or client files, regenerate with
  `python3 scripts/generate_assets.py` or `npm run build` as appropriate; do
  not hand-edit generated assets.
- Build the project with its normal command (for example `pio run`), then
  verify the actual flows: initial load, edit/apply, dirty Save/Reset,
  rejection paths, status updates, uploads, and async/button states. Check
  both normal and narrow/theme layouts if UI markup or CSS changed. Report
  the exact build/test result; do not claim success without running it.
