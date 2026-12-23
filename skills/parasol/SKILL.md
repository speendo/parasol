---
name: parasol
description: Use when adding or changing a Parasol web settings UI in an ESP32 firmware project: choosing fields or buttons, wiring callbacks and persistence, handling dirty/save/reset flows, replaceable options or text suggestions, file uploads, asset generation, or checking compatibility with the installed Parasol version.
---

# Parasol Integration

Operating guide for integrating Parasol into an ESP32 firmware project where
Parasol has already been chosen. The installed package's local reference is
authoritative; do not copy API definitions from memory.

## Inspect first

Before editing, determine:

- **Installed Parasol and version:** find the package (`lib_deps`, `lib/`,
  `.pio/libdeps/`, `components/`, or a vendored directory) and read its
  `library.json` and `include/prsl.h`. Read those before advising on APIs.
- **Correct reference:** use the installed package's local `README.md`,
  `API_REFERENCE.md`, `WS_PROTOCOL.md`, `docs/reference/`,
  `docs/guides/quick-start.md`, and examples. If local docs are missing, use
  the versioned GitHub reference matching that version
  (`https://github.com/speendo/parasol/tree/v<version>/...`), never `main`.
  Do not recommend APIs, fields, callbacks, or wire messages absent from the
  installed header/version.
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

## Common flows

Use the installed version's canonical references and examples instead of
copying them into the adopter project:

- Quick start: `docs/guides/quick-start.md` and `examples/basic/`.
- Wi-Fi scanning, Save vs Join, and manual SSID fallback:
  `examples/wifi/README.md`.
- Demo with LED/file/status/messages: `examples/demo/`.
- Deferred upload flow: `examples/upload/main.c`.
- Guarded page: `examples/secure/README.md`.
- Runtime semantics: `docs/reference/behavior.md`; wire format:
  `WS_PROTOCOL.md` and `docs/reference/field-format.md`; build-time config:
  `docs/reference/configuration.md`.
