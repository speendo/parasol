# Build-Time Configuration

Parasol bakes the browser UI, CSS, and selected configuration values into
`src/prsl_assets.c` / `src/prsl_assets.h` at build time. The committed default
assets work without any setup; regenerate them whenever you change
`parasol_config.json`, `index.html`, `app.min.js`, or `pico.jade.min.css`.

> Stability policy: see [Stability](../../README.md#stability) in the README.

## Table of Contents

- [Configuration file](#configuration-file)
- [Asset generation](#asset-generation)
- [Build integration](#build-integration)
- [Related references](#related-references)

---

## Configuration file

`parasol_config.json` in the repository root controls page-level values.
These keys are read by `scripts/generate_assets.py`:

| Key | Type | Default | Description |
|---|---|---|---|
| `title` | string | `"PARASOL"` | Browser page title. |
| `logo` | string | `"/logo.png"` | Navbar logo URL. |
| `favicon` | string | `"/favicon.ico"` | Favicon URL. |
| `always_show_save` | boolean | `false` | Keep Save visible even when not dirty. |
| `ack_timeout_ms` | number | `5000` | Apply acknowledgement timeout in milliseconds, emitted as page metadata for client recovery. |
| `colors` | object | `{}` | CSS custom-property overrides injected into the page. Keys must start with `--` and match the lower-case custom-property pattern; values must be non-empty strings without `;`, `{`, `}`, `<`, `>`, newlines, or C0/C1 control characters. |

Example:

```json
{
  "title": "Device Console",
  "logo": "/logo.png",
  "favicon": "/favicon.ico",
  "always_show_save": false,
  "ack_timeout_ms": 5000,
  "colors": {
    "--pico-primary": "light-dark(#007a50, #00b478)"
  }
}
```

The default `parasol_config.json` keeps the Jade palette. Only color
properties accepted by the generator are injected; invalid keys or values make
generation fail rather than silently producing broken CSS. The full wire and
client behavior for `ack_timeout_ms` is described in
[`WS_PROTOCOL.md`](../../WS_PROTOCOL.md).

---

## Asset generation

The canonical generator is `scripts/generate_assets.py`. It is deterministic:
gzip output uses fixed metadata so committed assets change only when their
inputs change.

```bash
python3 scripts/generate_assets.py
```

With no arguments it reads `index.html`, `app.min.js`, `pico.jade.min.css`,
and `parasol_config.json` from the repository root and writes
`src/prsl_assets.c` and `src/prsl_assets.h`. Pass `--assets-src`, `--config`,
and `--out-dir` to generate into another directory.

The JavaScript minifier is run before asset generation by `npm run build`:

```bash
npm run build
```

`npm run build` runs Terser on `app.js` to produce `app.min.js`, then runs the
asset generator. After changing client files or configuration, commit the
updated assets so firmware builds use the same bytes.

---

## Build integration

- **PlatformIO / Arduino:** the committed `src/prsl_assets.c` and
  `src/prsl_assets.h` are compiled automatically. To regenerate as part of a
  build, invoke `scripts/generate_assets.py` in a pre-build script so the
  committed copy stays in sync.
- **ESP-IDF CMake:** `cmake/generate_assets.cmake` invokes the same Python
  generator into the build directory, taking `ASSETS_SRC`, `CONFIG_FILE`, and
  `OUT_DIR` from the CMake configuration. This keeps ESP-IDF builds aligned
  with the canonical generator without modifying the source tree.
- **CI:** the repository checks that committed assets match regeneration and
  that the CMake generator produces the same bytes. If you change inputs,
  update the assets before committing.

The generator validates `colors` keys/values and renders them into the page's
CSS custom properties. Other configuration keys are substituted into
`index.html` placeholders before gzip packing. Stale assets silently serve the
old UI, so regenerate whenever inputs change.

---

## Related references

- [README](../../README.md)
- [C API reference](../../API_REFERENCE.md)
- [WebSocket protocol](../../WS_PROTOCOL.md)
- [Field array format](field-format.md)
