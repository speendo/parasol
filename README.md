# PARASOL

Web-based configuration UI for ESP32 devices. Renders live settings forms,
handles dirty tracking, syncs changes via WebSocket, and streams file uploads
(e.g. firmware, config, or asset files) to a firmware callback in chunks.

## Requirements

- Modern browser with `light-dark()` and CSS nesting support (recent Chrome, Firefox, Safari, Edge)
- ESP32 running PARASOL firmware, **or** the Python test server for development

## Stability

PARASOL is pre-1.0. We aim for stability and avoid churn, but
we do not guarantee wire-format or public API compatibility yet:

- Minor releases (`0.Y.0`) may include breaking wire-format or public API
  changes when a bug, quirk, or correctness fix requires it.
- Patch releases (`0.Y.Z`) are for fixes and should not intentionally break the
  wire format or public API.
- Breaking changes are called out in [`CHANGELOG.md`](CHANGELOG.md) and the
  upgrade notes.

## Quick Start (Browser-side development)

**Try it:** [simulated-device showcase](https://speendo.github.io/parasol/demo/) — works without hardware or a backend.

```bash
# Install dependencies
npm install

# Start the Python test server
pip install fastapi uvicorn
uvicorn test_server.main:app --host 127.0.0.1 --port 8000

# Optional: start the shared demo preview
PARASOL_DEMO=1 uvicorn test_server.main:app --host 127.0.0.1 --port 8000

# Run tests
npm test                          # all tests
npm run test:unit                 # vitest unit tests
npm run test:e2e                  # Playwright e2e tests
npm run test:e2e:showcase         # static showcase Playwright tests

# Build (minify JS)
npm run build
```

## Documentation

| Document | Audience | Content |
|---|---|---|
| [`docs/guides/quick-start.md`](docs/guides/quick-start.md) | New firmware developers | Guided walkthrough of the minimal working example |
| [`API_REFERENCE.md`](API_REFERENCE.md) | ESP32 firmware developers | Canonical C API reference — lifecycle, groups, fields, buttons, uploads, callbacks, runtime access |
| [`WS_PROTOCOL.md`](WS_PROTOCOL.md) | Developers debugging WebSocket traffic | Message format reference — status, settings, apply, ack, sync, button/options patches, uploads |
| [`docs/reference/behavior.md`](docs/reference/behavior.md) | Firmware developers and client authors | Draft/store/persisted layers, dirty/save/reset semantics, task contexts |
| [`docs/reference/configuration.md`](docs/reference/configuration.md) | Firmware developers | `parasol_config.json` and generated asset behavior |
| [`docs/reference/field-format.md`](docs/reference/field-format.md) | Developers and custom clients | Field/button entries, opts, replaceable options, status and upload payloads |
| [`examples/demo/README.md`](examples/demo/README.md) | Firmware developers | Complete demo/adaptation guide (LED, Wi-Fi scan/join, upload, status, serial) |
| [`examples/wifi/README.md`](examples/wifi/README.md) | Firmware developers | Focused Wi-Fi scan/Save/Join example |
| [`skills/parasol/SKILL.md`](skills/parasol/SKILL.md) | AI agents integrating Parasol | Portable agent operating guide and version-aware reference map |
| [`docs/BACKLOG.md`](docs/BACKLOG.md) | Contributors | Living list of open work before/after 1.0, deferred items, and resolved/superseded decisions |
| [`docs/superpowers/specs/2026-06-18-unified-settings-design.md`](docs/superpowers/specs/2026-06-18-unified-settings-design.md) | Contributors | Full architecture spec, API contract, JSON wire format, state machine *(internal design artifact — may reference superseded APIs)* |

## Passwords and security

`PRSL_PASSWORD` fields are write-only end to end. The device store keeps the
real secret for `on_get`/`on_save`/`prsl_get`, but settings, status, sync,
pushes, reconnects, and acks carry only `"set": true|false` and never `value`.
The browser shows a stored secret as `•` (U+2022) bullets (`attrs.minlength`
when positive, else 8, capped at 256) with a **Clear** button; typing a
replacement or pressing Clear applies it, and empty/omitted input keeps the
stored secret. `clear_disabled = true` only hides Clear — reject
`PRSL_VAL_NULL` in `on_set` to forbid clearing. Keep the store in sync with
`prsl_set_*` in `on_set` so `set` is accurate, never log or echo the password,
and note that a password equal to the exact rendered bullet mask is reserved
and unsupported.

Write-only passwords do not add TLS or authentication: a secret still crosses
the wire once on set/clear over plain HTTP, NVS/RAM is not encrypted or
zeroized when replaced, and recovery/ack confirms only set/unset state, not
secret equality. Cross-origin hardening is built in: mutating JSON POST routes
require `Content-Type: application/json` (`415` otherwise, before the body is
parsed/applied), no CORS headers or `OPTIONS` handling are added, and `/api/events`
WebSocket upgrades reject a present foreign `Origin` with `403` (missing
`Origin` is allowed for non-browser clients; `Origin: null` is rejected).
These are mitigations, not authentication; DNS rebinding remains possible when
an attacker controls both `Origin` and `Host`, and a TLS/reverse proxy must
preserve the external `Host` including a non-default port. See the security
note in [`docs/guides/quick-start.md`](docs/guides/quick-start.md), the limits
in [`docs/reference/behavior.md`](docs/reference/behavior.md#passwords-and-security),
and [`examples/secure`](examples/secure/README.md).

## AI agent skill

A portable agent skill lives at [`skills/parasol/SKILL.md`](skills/parasol/SKILL.md).
Copy the `skills/parasol/` directory into your agent's skills directory — for
example `.opencode/skills/parasol`, `.claude/skills/parasol`, or
`.agents/skills/parasol` where supported — and invoke it through the agent's
normal skill mechanism, or ask the agent to integrate Parasol in your project.
The skill is harness-neutral: it inspects the installed Parasol version and
`prsl.h`, prefers that version's local references/examples, and falls back to
the matching versioned GitHub reference. Automatic selection depends on the
harness.

## Installing on ESP32

Add to `platformio.ini`:

```ini
; Tarball — clean, minimal (recommended):
lib_deps = https://github.com/speendo/parasol/releases/download/v0.12.0/parasol-v0.12.0.tar.gz

; Git — full repo (for development):
lib_deps = https://github.com/speendo/parasol.git#v0.12.0
```

> **Arduino IDE:** install `ESPAsyncWebServer` (the `esp32async` fork) through
> Library Manager and let it resolve `AsyncTCP`; cJSON comes from the
> Arduino-ESP32 core. PlatformIO is recommended for examples and reproducible
> builds; a full Arduino IDE recipe is planned for a later release.

> **ESP-IDF:** extract the same pinned tarball/tag into `components/parasol/`,
> provide `esp32async/ESPAsyncWebServer` as a component, and use ESP-IDF's
> `cJSON` component (`REQUIRES cJSON`). CMake generates assets into the build
> directory.

> **Assets:** default `prsl_assets.h`/`prsl_assets.c` (gzip of the minified UI,
> config-injected) are committed under `src/` and auto-compiled by PlatformIO
> and Arduino — default users need zero generation. To customize
> (`title`/`logo`/`favicon`/`always_show_save`/`ack_timeout_ms`/`colors`), edit `parasol_config.json`
> and `index.html`, then run `python3 scripts/generate_assets.py` (or wire it
> as `extra_scripts = pre:scripts/generate_assets.py`) so the committed copy
> stays in sync. ESP-IDF generates into the build dir via CMake, which invokes
> the same `scripts/generate_assets.py` — every path emits identical bytes.
>
> **Colors:** `colors` in `parasol_config.json` maps CSS custom properties to
> values and is injected into the page at build time. The default config keeps
> the Jade palette. Any Blades CSS variable can be overridden, including
> `--prsl-warning-color` and `--prsl-danger-color`; see the
> [Blades CSS variable reference](https://blades.dev/css/variables/).
> Regenerate assets after editing.
>
> **Dependencies:** list only ESPAsyncWebServer (the actively maintained `esp32async` fork — me-no-dev's original is archived) in `lib_deps`. Do **not** list cJSON — it ships inside the Arduino-ESP32 core (ESP-IDF's `json` component; ESP-IDF CMake users get it via `REQUIRES cJSON`). A separately-installed cJSON package is both unnecessary and harmful: `DaveGamble/cJSON` is not on the PlatformIO registry (unresolvable), and republished copies bundle their own `test.c`/`fuzzing` `main()`s that break the final link. Do **not** list `AsyncTCP` explicitly — the fork resolves its transport transitively. If you pull the superseded `me-no-dev/ESPAsyncWebServer@^3.6` tree (which drags in RP2040 ports), add `lib_ignore = AsyncTCP_RP2040W` to keep the RP2040 transport out of an ESP32 build.

## Upgrading from 0.11

- **API:** add server-owned buttons with `prsl_add_button` / `prsl_set_button`
  and the `POST /api/button` route. Buttons never store values, do not
  participate in Save/Reset/dirty/status, and are enforced on the device.
- **Choices:** add initial options via `prsl_add_field_opts` and replace option
  lists at runtime with `prsl_set_field_options` (select, radio, and editable
  text suggestions). The library copies runtime option strings; callers can
  release their buffers immediately.
- **Wire additions (custom clients):** settings groups may now contain ordered
  `["button", label, opts]` entries; buttons patch via `type:"button"` and
  options via `type:"options"`. Custom clients must ignore button entries in
  value handling. See [`WS_PROTOCOL.md`](WS_PROTOCOL.md) and
  [`docs/reference/field-format.md`](docs/reference/field-format.md).
- **Client:** replaceable options and the accessible suggestion combobox work
  without browser-native datalist; deterministic gzip total is +804 bytes.
- **Examples and docs:** new focused `examples/wifi` scan/Save/Join example,
  demo parity for Wi-Fi buttons/suggestions, rewritten references and guides,
  portable agent skill, and a self-describing release tarball. The example
  firmware now starts async scans with `esp_wifi_scan_start()` and completes
  them on `ARDUINO_EVENT_WIFI_SCAN_DONE`.
- Older upgrade notes are in [`CHANGELOG.md`](CHANGELOG.md).

## Troubleshooting

- **Asset generation:** default `prsl_assets.h`/`prsl_assets.c` (gzip of the minified UI, config-injected) are committed under `src/` and auto-compiled by PlatformIO and Arduino — default users need zero generation. To customize (`title`/`logo`/`favicon`/`always_show_save`/`ack_timeout_ms`/`colors`), edit `parasol_config.json` and `index.html`, then run `python3 scripts/generate_assets.py` (or wire it as `extra_scripts = pre:scripts/generate_assets.py`) so the committed copy stays in sync. Stale assets silently serve the wrong UI.
- **C++ compound literals:** option structs must be `static const prsl_field_opts_t` objects. C99 compound literals passed inline at file scope are not safely initialised and are rejected by some toolchains.
- **`prsl_get` returns `NULL`:** it only reads fields stored as strings. Numeric/boolean fields need the typed getters `prsl_get_int` / `prsl_get_float` / `prsl_get_bool`.
- **Dirty flag:** if firmware never calls `prsl_set_dirty(true)`, the Save button never shows and a Save click is a silent no-op. Call `prsl_set_dirty(true)` inside `on_set` (or wherever external state changes).
- **`_`-prefixed groups:** reserved for protocol meta-fields. `prsl_add_group` rejects IDs starting with `_` (`ESP_ERR_INVALID_ARG`) — a `_`-group has no valid interpretation. Use a non-underscore ID.
- **Registration order matters:** all groups must be added before their fields (`prsl_add_field` on an unknown group returns `ESP_ERR_NOT_FOUND`), and ALL registration must finish before `prsl_init`.
- **Reset button:** appears only when an `on_reset` callback is registered and the form is dirty (or `always_show_save` is set). A successful reset clears the dirty flag.
- **Uploads — limits are device-enforced, `accept` is advisory.** `max_size` and the name/`accept` checks run on the device, not just in the browser; a raw client can bypass the picker, so content checks belong in `on_upload`. `accept` is a picker/policy hint, not a security boundary.
- **Uploads are unauthenticated by default**, like the rest of the UI. The library adds no auth; see the 1.0 security item in `docs/BACKLOG.md` for endpoint partition and HTTP/WS auth.
- **Uploads require `Content-Length`.** Chunked transfer is rejected (`411`); the device must know the size up front to enforce `max_size`.
- **One upload at a time.** A second upload (or Save/Reset/Reboot) while one is in flight returns `409`. `_meta.uploading` in settings payloads is device-global and locks the UI in every tab.

See [`API_REFERENCE.md`](API_REFERENCE.md) for the complete C API.
