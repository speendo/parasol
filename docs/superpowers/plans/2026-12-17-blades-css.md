# Blades CSS Pico Fork and Configurable Colors Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the archived Pico CSS 2.1.1 stylesheet with Blades CSS' maintained Pico fork and make colors configurable through `parasol_config.json`.

**Architecture:** Keep the existing `/pico.jade.min.css` asset path and asset symbol. `scripts/generate_assets.py` validates an optional `colors` map of CSS custom properties, renders a `:root{...}` block into the existing `index.html` `<style>` placeholder, and the test server renders the same colors. Blades' own semantic variables are used directly; only `--prsl-warning-color` and `--prsl-danger-color` are added for states Blades does not name.

**Tech Stack:** Vanilla JS (`app.js`, terser), HTML/CSS, Python 3 asset generator, FastAPI test server, pytest, Vitest, Playwright, ESP32 asset gzip pipeline.

**Spec:** `docs/superpowers/specs/2026-12-17-blades-css-design.md`

## Global Constraints

- Node: `. ~/.nvm/nvm.sh && export PATH="/config/.nvm/versions/node/v24.17.0/bin:$PATH"`.
- Branch: `feature/blades-css`, stacked on the unmerged `feature/0.11-preview` branch. Do not merge the preview branch until its look-and-feel sign-off is complete.
- Keep the public asset path `/pico.jade.min.css` and the symbol `pico_jade_min_css_gz` unchanged.
- No wire-format, C API, firmware behavior, or version bump changes.
- After any change to `index.html`, `app.js`, or `pico.jade.min.css`, run `npm run build` and commit `app.min.js` and `src/prsl_assets.c`/`src/prsl_assets.h` with the source change.
- Validation rules for `colors`: keys must match `^--[a-z][a-z0-9-]*$`; values must be non-empty strings with no `;`, `{`, `}`, `<`, `>`, or control characters; output is `:root{--name:value;...}` with no trailing semicolon after the final declaration. Empty/missing `colors` produces an empty string.
- Footprint target: `pico_jade_min_css_gz_len <= 11200` and `index_html_gz_len + pico_jade_min_css_gz_len < 13452` (the current committed CSS + HTML total).
- Test setup: `. .venv/bin/activate` for pytest; Playwright uses port 8000, so stop any preview server before `npm run test:e2e`.

## Review Focus

- A colors value contains `;`, `}`, or `<` — the generator must reject it instead of emitting broken CSS or HTML.
- `colors` is missing or empty — the page must still define `--prsl-warning-color`/`--prsl-danger-color`, contain no literal `{{COLOR_CSS}}`, and not inherit broken colors from Blades.
- The default Jade palette is accidentally lost when replacing Pico — e2e must see `#007a50` in the resolved `--pico-primary` value.
- Status warning/error token names drift between `app.js`, CSS, and tests — unit tests pin the token strings and e2e checks that computed colors actually differ from inherited body text.
- The test server and committed device assets diverge — test-server HTML injection and `npm run build` asset lengths must agree; `pytest test_server -q` and the CI asset-sync check cover this.

## Playbook: Before and After This Plan

### Before starting

- Work on `feature/blades-css`, stacked on the unmerged `feature/0.11-preview` branch. Do not merge the preview branch yet.
- Finish this plan before the preview look-and-feel sign-off (Task 14 of `2026-11-30-client-fixes-and-preview.md`): the CSS replacement changes the visual baseline, so reviewing the preview before it would be wasted work.
- The 0.10.0 release gate is independent and still open: `docs/release/0.10-hardware.md` is unchecked, no `v0.10.0` tag exists, and `README.md` install URLs still target `v0.9.0`. Do not tag or bump install URLs in this plan.
- If network access to jsDelivr is unavailable, use the committed/cached Blades v3.1.4 file with the exact checksum in Task 3; do not hand-edit the vendored CSS.

### After this plan is merged

1. **Finish preview sign-off (0.11 UI).** Review the preview at desktop and narrow widths with the new CSS; make only labels/help/order/seed changes. Append `; preview approved <YYYY-MM-DD>` to the `Status:` line of `docs/superpowers/specs/2026-11-29-demo-example-design.md`, then merge `feature/0.11-preview` (including this branch) to `main`.
2. **Write and execute the demo firmware plan.** `examples/demo` (PlatformIO project, schema-matching registrations, LittleFS/NVS/LED/Wi-Fi/serial behaviors) + `scripts/check_demo_schema.py` drift guard + CI build step. This is blocked on the frozen preview schema.
3. **Write and execute the showcase/0.11 release plan.** Static showcase (`showcase/mock.js`, `scripts/build_showcase.py`, `.github/workflows/pages.yml`, `tests/showcase/` with Playwright), then 0.11 docs/presentation pass, stability/semver, PlatformIO distribution, demo hardware session, and the 0.11.0 release.
4. **Run the 0.10.0 hardware gate.** Complete `docs/release/0.10-hardware.md`, then merge/tag `v0.10.0`, wait for the release job, and update README install URLs to `v0.10.0`.
5. **Refresh `docs/BACKLOG.md`.** Record the Blades CSS/colors work as done and keep the open 0.10 and 0.11 gates accurate. The backlog remains the living source of truth; this plan is historical after merge.

---

### Task 1: Add configurable color CSS and render it in the page and test server

**Files:**
- Modify: `scripts/generate_assets.py`
- Modify: `parasol_config.json`
- Modify: `index.html`
- Modify: `test_server/main.py`
- Create: `test_server/test_colors.py`
- Modify (generated): `src/prsl_assets.c`, `src/prsl_assets.h`

**Interfaces:**
- Produces `render_color_css(colors) -> str` in `scripts/generate_assets.py`. It accepts `None` or a `dict`, raises `ValueError` on invalid input, and returns `""` or `:root{...}`.
- `config_values(path)` gains a `"color_css"` string entry.
- `test_server/main.py` defines module-level `PARASOL_COLOR_CSS` and substitutes `{{COLOR_CSS}}` in `GET /`.

- [ ] **Step 1: Write the failing color tests**

Create `test_server/test_colors.py`:

```python
import pytest
from fastapi.testclient import TestClient
from scripts.generate_assets import render_color_css
from test_server.main import app


def test_render_color_css_empty():
    assert render_color_css(None) == ""
    assert render_color_css({}) == ""


def test_render_color_css_emits_declared_properties():
    assert render_color_css({
        "--pico-primary": "#007a50",
        "--prsl-warning-color": "light-dark(#9a5b00, #ffb74d)",
    }) == ":root{--pico-primary:#007a50;--prsl-warning-color:light-dark(#9a5b00, #ffb74d)}"


@pytest.mark.parametrize("key", ["primary", "--Bad", "--bad key", "--bad;key"])
def test_render_color_css_rejects_invalid_keys(key):
    with pytest.raises(ValueError):
        render_color_css({key: "#fff"})


@pytest.mark.parametrize("value", ["", "#fff;color:red", "red}", "<script>", "red\nblue", 5])
def test_render_color_css_rejects_invalid_values(value):
    with pytest.raises(ValueError):
        render_color_css({"--pico-primary": value})


def test_root_injects_default_colors():
    html = TestClient(app).get("/").text
    assert "{{COLOR_CSS}}" not in html
    assert "--pico-primary:light-dark(#007a50, #00b478)" in html
    assert "--prsl-warning-color" in html
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `. .venv/bin/activate && pytest test_server/test_colors.py -q`
Expected: FAIL with `ImportError: cannot import name 'render_color_css' from 'scripts.generate_assets'`.

- [ ] **Step 3: Implement the generator, config defaults, page placeholder, and server injection**

In `scripts/generate_assets.py`:

- `import re`
- Add a key regex `^--[a-z][a-z0-9-]*$`.
- Implement `render_color_css(colors)`:
  - return `""` when `colors` is `None` or `{}`;
  - raise `ValueError` unless `colors` is a dict;
  - raise `ValueError` unless every key is a string matching the regex and every value is a non-empty string containing none of `;`, `{`, `}`, `<`, `>`, `\n`, `\r` (and no character with `ord(c) < 32`);
  - return `":root{" + ";".join(f"{key}:{value.strip()}" for key, value in colors.items()) + "}"`.
- Add `"color_css": render_color_css(cfg.get("colors"))` to `config_values`.
- Include `("{{COLOR_CSS}}", vals["color_css"])` in the placeholder replacement loop.

In `parasol_config.json`, add the default Jade override map:

```json
  "colors": {
    "--pico-primary": "light-dark(#007a50, #00b478)",
    "--pico-primary-background": "#007a50",
    "--pico-primary-underline": "light-dark(#007a5080, #00b47880)",
    "--pico-primary-hover": "light-dark(#005f3d, #00cc88)",
    "--pico-primary-hover-background": "light-dark(#006d46, #00895a)",
    "--pico-primary-focus": "light-dark(#00a66e80, #00b47860)",
    "--pico-text-selection-color": "light-dark(#00a66e40, #00b47830)"
  }
```

In `index.html`, add at the top of the existing `<style>` block, before the existing rules:

```css
      :root {
        --prsl-warning-color: light-dark(#9a5b00, #ffb74d);
        --prsl-danger-color: light-dark(#b3261e, #ff6b6b);
      }
      {{COLOR_CSS}}
```

In `test_server/main.py`:

- Add `from scripts.generate_assets import render_color_css`.
- After `BASE`, read the config and define:
  `PARASOL_COLOR_CSS = render_color_css(json.loads((BASE / "parasol_config.json").read_text()).get("colors"))`
- In `get_root()`, add:
  `html = html.replace("{{COLOR_CSS}}", PARASOL_COLOR_CSS)`

Run `npm run build` with the Node environment above to regenerate `src/prsl_assets.c` and `src/prsl_assets.h`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `. .venv/bin/activate && pytest test_server/test_colors.py -q` → PASS
Run: `. .venv/bin/activate && pytest test_server -q` → PASS
Run: `npm run test:unit` → PASS

- [ ] **Step 5: Commit**

```bash
git add scripts/generate_assets.py parasol_config.json index.html test_server/main.py test_server/test_colors.py src/prsl_assets.c src/prsl_assets.h
git commit -m "feat: add configurable color CSS and Jade defaults"
```

---

### Task 2: Switch status and custom styles to semantic color tokens

**Files:**
- Modify: `app.js`
- Modify: `index.html`
- Modify: `tests/unit/app.test.js`
- Modify: `tests/e2e/message.test.js`
- Modify (generated): `app.min.js`, `src/prsl_assets.c`, `src/prsl_assets.h`

**Interfaces:**
- Consumes the tokens added by Task 1: `--prsl-warning-color`, `--prsl-danger-color`.
- Produces `showError()` using `var(--prsl-danger-color)` and `showMessage()` using `var(--prsl-warning-color)` for warnings and `var(--prsl-danger-color)` for errors.

- [ ] **Step 1: Write the failing test updates**

In `tests/unit/app.test.js`, update the status assertions and names:

- `showError sets status bar text and danger color`: expect `var(--prsl-danger-color)`.
- `shows WARNING with the warning glyph in warning color`: expect `var(--prsl-warning-color)`.
- `shows ERROR with the error glyph in danger color`: expect `var(--prsl-danger-color)`.
- `renders a protocol error frame as an ERROR message`: expect `var(--prsl-danger-color)`.

In `tests/e2e/message.test.js`, update the warning and error tests:

- warning: keep the warning text assertion, expect inline style `var(--prsl-warning-color)`, and assert the computed color differs from `document.body`'s computed color.
- error: expect inline style `var(--prsl-danger-color)`, and assert the computed color differs from `document.body`'s computed color.

Use this assertion shape after the existing inline-style assertion:

```js
expect(await page.locator('#status-bar').evaluate(function (el) {
  return getComputedStyle(el).color !== getComputedStyle(document.body).color
})).toBe(true)
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm run test:unit` under the Node setup.
Expected: FAIL because `app.js` still uses `var(--pico-color-red)` and `orange`.

Run: `npx playwright test tests/e2e/message.test.js` (with the test server available via the Playwright config).
Expected: FAIL on the inline-style assertions.

- [ ] **Step 3: Implement the token usage**

In `app.js`:

- `showError`: `setStatus(msg, 'var(--prsl-danger-color)');`
- `showMessage`: warning branch sets `color = 'var(--prsl-warning-color)';`; error branch sets `color = 'var(--prsl-danger-color)';`.

In `index.html`:

- `.sticky-bar.pending`: `border-top: 3px solid var(--prsl-warning-color);`
- `#nav-actions .nav-action a`: `color: var(--prsl-danger-color);`

Run `npm run build` (Node environment above) to rebuild `app.min.js` and the committed assets.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm run test:unit` → PASS
Run: `npm run test:e2e` → PASS

- [ ] **Step 5: Commit**

```bash
git add app.js app.min.js index.html tests/unit/app.test.js tests/e2e/message.test.js src/prsl_assets.c src/prsl_assets.h
git commit -m "refactor: use semantic status color tokens"
```

---

### Task 3: Replace Pico with the Blades Pico fork

**Files:**
- Modify: `pico.jade.min.css`
- Create: `tests/e2e/theme.test.js`
- Modify (generated): `src/prsl_assets.c`, `src/prsl_assets.h`

**Interfaces:**
- Consumes the color placeholder and `{{COLOR_CSS}}` injection from Task 1.
- Produces a stylesheet served at the unchanged `/pico.jade.min.css` path whose content is Blades CSS' Pico fork v3.1.4.

- [ ] **Step 1: Write the failing theme test**

Create `tests/e2e/theme.test.js`:

```js
import { test, expect } from '@playwright/test'

test('page serves the Blades Pico fork with Jade defaults', async ({ page, request }) => {
  const css = await request.get('/pico.jade.min.css')
  expect(await css.text()).toContain("Blades CSS' Pico fork")

  await page.goto('/')
  const primary = await page.evaluate(function () {
    return getComputedStyle(document.documentElement).getPropertyValue('--pico-primary').trim()
  })
  expect(primary).toContain('007a50')
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx playwright test tests/e2e/theme.test.js`
Expected: FAIL because the current stylesheet is Pico CSS v2.1.1.

- [ ] **Step 3: Vendor the Blades stylesheet**

Replace `pico.jade.min.css` with the exact Blades CSS v3.1.4 Pico-core file:

```bash
curl -fsSL https://cdn.jsdelivr.net/npm/@sveti/blades@3.1.4/css/pico.min.css -o pico.jade.min.css
wc -c pico.jade.min.css
sha256sum pico.jade.min.css
```

Expected: `71584` bytes and SHA-256 `b73c43f4864c539f530abe0083b510dd4bccf15bee758a3fa4dc8bb64aef89a9`.

Run `npm run build` (Node environment above) to regenerate the assets.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm test` → PASS (build, native, Vitest, Playwright)
Run: `. .venv/bin/activate && pytest test_server -q` → PASS

- [ ] **Step 5: Commit**

```bash
git add pico.jade.min.css src/prsl_assets.c src/prsl_assets.h tests/e2e/theme.test.js
git commit -m "build: replace Pico CSS with Blades Pico fork"
```

---

### Task 4: Document colors and verify the footprint

**Files:**
- Modify: `README.md`
- Modify: `CHANGELOG.md`
- Modify: `docs/superpowers/specs/2026-11-29-demo-example-design.md`

**Interfaces:**
- Consumes the generator behavior from Task 1 and the Blades asset from Task 3.

- [ ] **Step 1: Update the documentation**

In `README.md`:

- Change the Requirements bullet to state that a modern browser with `light-dark()` and CSS nesting support is required.
- Update both asset customization paragraphs to include `colors` in the configurable keys.
- Add a short **Colors** note after the install asset note:

```markdown
> **Colors:** `colors` in `parasol_config.json` maps CSS custom properties to
> values and is injected into the page at build time. The default config keeps
> the Jade palette. Any Blades CSS variable can be overridden, including
> `--prsl-warning-color` and `--prsl-danger-color`; see the
> [Blades CSS variable reference](https://blades.dev/css/variables/).
> Regenerate assets after editing.
```

In `CHANGELOG.md`, add an `## Unreleased` section at the top:

```markdown
## Unreleased
- UI: replace archived Pico CSS 2.1.1 with the maintained Blades CSS Pico fork v3.1.4. Keep the `/pico.jade.min.css` path; add configurable `colors` in `parasol_config.json` with Jade defaults, plus semantic `--prsl-warning-color`/`--prsl-danger-color` tokens.
```

In `docs/superpowers/specs/2026-11-29-demo-example-design.md`, update the `scripts/build_showcase.py` description to note that it renders `{{COLOR_CSS}}` from `parasol_config.json` in addition to the other placeholders.

- [ ] **Step 2: Run final verification**

Run: `npm run build` under the Node setup.
Run: `npm test` → PASS.
Run: `. .venv/bin/activate && pytest test_server -q` → PASS.
Run: `git diff --check` → no output.
Run:

```bash
grep -n 'pico-color-red\|orange' app.js index.html tests/unit/app.test.js tests/e2e/message.test.js
```

Expected: no matches (historical docs/plans are not part of this check).

Run:

```bash
grep -E 'const size_t (index_html_gz|pico_jade_min_css_gz)_len' src/prsl_assets.c
```

Expected: `pico_jade_min_css_gz_len <= 11200` and the sum of the two lengths is below `13452`.

Optionally run the preview at desktop and narrow widths:

```bash
. .venv/bin/activate
uvicorn test_server.main:app --host 127.0.0.1 --port 8000
```

Check forms, `details.dropdown`, the dialog, switches/ranges, status colors, and the responsive nav. Stop the preview before running Playwright.

- [ ] **Step 3: Commit**

```bash
git add README.md CHANGELOG.md docs/superpowers/specs/2026-11-29-demo-example-design.md
git commit -m "docs: document Blades CSS and color configuration"
```
