# Blades CSS Pico fork and configurable colors

Date: 2026-12-17
Status: approved (2026-12-17)

> **Addendum (2026-12-17):** the follow-up message work in
> `2026-12-17-message-row-and-change-dialog-design.md` keeps the Blades fork,
> the no-toast/no-framework decision, and configurable semantic tokens, but
> changes two details here: `--prsl-info-color` joins the app tokens, and
> `app.js` no longer passes inline `setStatus` colors. The status bar becomes
> `#status-row`, with icon accent and left border selected by CSS
> `data-level` from the semantic tokens. The old footer status bar, dismissal
> behavior, and `setStatus` wording below are historical.

## Why

Pico CSS v2.1.1 is archived and no longer maintained. Parasol ships a copy of
its Jade theme as `pico.jade.min.css`; the UI depends on its semantic HTML
styling, form controls, dropdowns, and dialog. Replace it with a maintained
fork while keeping the footprint small, and use the change to make colors
configurable at build time.

## Goals

- Replace archived Pico CSS 2.1.1 with the maintained Blades CSS Pico fork.
- Preserve the existing Jade green palette by default.
- Use Blades' semantic CSS variables directly instead of shadowing every color
  with a second palette.
- Add app-level tokens only where Blades has no semantic equivalent:
  `--prsl-warning-color` and `--prsl-danger-color`.
- Allow downstream users to override any color variable through
  `parasol_config.json` without runtime cost on the ESP32.
- Keep the default UI footprint at or below the current CSS + HTML gzip total.

## Non-goals

- No wire-format, C API, or firmware behavior changes.
- No toast component, toast animation, or alert framework swap. The existing
  footer status bar and dismissal behavior stay.
- No client-side theme picker or runtime CSS injection.
- No rename of `/pico.jade.min.css` or its asset symbol; keeping the path avoids
  breaking the secure example allowlist and existing routes.
- No version bump or release tag as part of this change.

## Constraints

- ESP32 flash budget matters: assets are gzipped into `src/prsl_assets.c`.
- Colors config is build-time only via `scripts/generate_assets.py`; all build
  paths (npm, PlatformIO extra script, CMake) use the same generator.
- The default config must preserve the current Jade palette.
- The test server must render the same color-injected HTML as the device so the
  preview and e2e tests see the real output.
- Blades Pico uses modern CSS (`light-dark()`, CSS nesting); document the modern
  browser requirement and do not add a legacy build.

## Approaches considered

- **Blades Pico core (chosen).** `@sveti/blades@3.1.4/css/pico.min.css`:
  71,584 raw / 11,134 gz, MIT, active (Dec 2026), keeps `--pico-*` variables
  and Pico markup. No toast/alert component, but our status bar is an existing
  footer status area, not a toast stack, and our custom CSS is small.
- **Blades full.** 77,947 raw / 12,405 gz; adds unused components, no
  alert/toast. Rejected.
- **µCSS.** 127,303 raw / 19,200 gz + `--mu-*` rename; has alert/toast and a
  CSS-only responsive navbar, but the extra bytes and migration churn outweigh
  the savings from our small custom nav/status code.
- **Pico Reforged.** Same Pico v2.1.1 filenames/variables with opt-in alert and
  toast extras; alert extra adds ~1.2 KB gz over its core. Newer/smaller
  project (9 GitHub stars at review time). Rejected in favor of the more
  established Blades core; our status bar remains custom.
- **Oat.** 7.3 KB CSS + 4.1 KB JS gz; ships toast JS and alert, but is not
  Pico-compatible (different classes/attributes, no `details.dropdown`), adds
  a JS asset route, and requires markup/nav changes. Rejected.
- **Sumi.css / Nimble.css.** Smaller classless baselines, but neither is a
  drop-in with the components we need; Nimble has no toast/alert. Rejected.

## Decisions

### Stylesheet

- Replace the contents of `pico.jade.min.css` with the exact vendored
  `@sveti/blades@3.1.4/css/pico.min.css` file (SHA-256
  `b73c43f4864c539f530abe0083b510dd4bccf15bee758a3fa4dc8bb64aef89a9`).
- Keep the filename and asset symbol `pico_jade_min_css_gz` unchanged; the
  license header identifies the Blades fork. Application CSS overrides live in
  `index.html`.

### Color tokens

- Reuse Blades tokens directly (`--pico-primary`, `--pico-secondary`,
  `--pico-muted-color`, `--pico-background-color`, `--pico-color`, etc.).
- Define two app-only tokens in `index.html` with light/dark values:
  - `--prsl-warning-color: light-dark(#9a5b00, #ffb74d)`
  - `--prsl-danger-color: light-dark(#b3261e, #ff6b6b)`
- `app.js` passes semantic token references to `setStatus`:
  warning -> `var(--prsl-warning-color)`, error -> `var(--prsl-danger-color)`.
- `.sticky-bar.pending` uses `--prsl-warning-color`; the Reboot nav action uses
  `--prsl-danger-color`.

### Configurable colors

- `parasol_config.json` gets an optional flat `colors` map from CSS custom
  property names to CSS values. Default config contains the seven Jade
  overrides for Blades' default theme:
  - `--pico-primary: light-dark(#007a50, #00b478)`
  - `--pico-primary-background: #007a50`
  - `--pico-primary-underline: light-dark(#007a5080, #00b47880)`
  - `--pico-primary-hover: light-dark(#005f3d, #00cc88)`
  - `--pico-primary-hover-background: light-dark(#006d46, #00895a)`
  - `--pico-primary-focus: light-dark(#00a66e80, #00b47860)`
  - `--pico-text-selection-color: light-dark(#00a66e40, #00b47830)`
- Users can override any Blades variable plus `--prsl-*`; README links
  <https://blades.dev/css/variables/>. No `--prsl-*` aliases are created for
  every Blades token.
- `scripts/generate_assets.py` exposes `render_color_css(colors)`, validates
  keys (`^--[a-z][a-z0-9-]*$`) and values (non-empty strings containing no
  `;`, `{`, `}`, `<`, `>`, or control characters), and returns
  `:root{...}` or `""`.
- `index.html` contains `{{COLOR_CSS}}` inside its existing `<style>` block.
  The generator replaces it; empty config emits no extra CSS.
- `test_server/main.py` imports `render_color_css`, reads
  `parasol_config.json`, and replaces `{{COLOR_CSS}}` in the same way.
- Missing `colors` is valid; the static `--prsl-*` fallbacks remain defined.

### Footprint

Current committed assets: `index_html_gz_len = 1824`,
`pico_jade_min_css_gz_len = 11628` (CSS + HTML = 13,452 gz). Blades core is
11,134 gz; Jade overrides + app tokens are expected to keep CSS + HTML below
the current total. The generator is build-time only; user overrides add bytes
only when configured. This change must not increase the committed CSS + HTML
gzip total.

### Browser support

Blades Pico relies on modern CSS (`light-dark()` and nesting). The README's
browser requirement is updated to state that a modern browser is required; no
legacy fallback is added.

## Verification

- Python tests cover color CSS generation, validation, and test-server
  injection.
- Vitest asserts the semantic token names in status styles.
- Playwright asserts warning/error colors resolve to a real computed color and
  that the page serves the Blades stylesheet with Jade defaults.
- Full `npm test`, `pytest test_server -q`, and `git diff --check` pass.
- Committed asset lengths are checked against the footprint target.
