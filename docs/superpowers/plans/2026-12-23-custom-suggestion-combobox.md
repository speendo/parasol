# Custom Text-Suggestion Combobox Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace browser-native `<datalist>` suggestions with a small accessible client-rendered combobox that works in all major browsers, including Firefox for Android, while staying within a hard +1024-byte gzipped client budget.

**Architecture:** Keep the existing wire/schema contract (`opts.options` on an editable `text` field). In `app.js`, replace `syncTextSuggestions` with a controller that renders a safe `role="listbox"` under the input, manages filtering/keyboard/pointer selection and ARIA, and rerenders in place on `type:"options"` updates. Add minimal styling to the inline `<style>` block in `index.html`. No firmware or server changes.

**Tech Stack:** Vanilla browser JS, Pico/Jade CSS variables, inline CSS, Vitest/jsdom, Playwright Chromium, Python build/gzip checks.

**Spec:** `docs/superpowers/specs/2026-12-20-v0.12-release-design.md`

## Global Constraints

- Preserve the wire contract exactly: text fields with `options` are `[value, label]` pairs; option updates remain separate from values/dirty/apply/save.
- Never build suggestion rows with `innerHTML`; every untrusted option value/label is written with `textContent` or DOM properties.
- Manual entry and hidden networks always work: the input remains an ordinary editable text field and the list never forces a value.
- Keep the client small and in the existing style: prefer `function` syntax, short local names, no libraries, no unused helpers. Remove the old datalist code.
- **Hard budget:** the deterministic gzipped growth of the built client (`app.min.js` + `index.html` + `pico.jade.min.css`, each via `gzip -9 -n -c`) must be **no more than 1024 bytes** over the pre-change baseline. Lower is better.
- No `examples/` or `test_server/` schema changes are required; update only their docs/tests where they assumed native datalist.
- Regenerate committed assets with `npm run build` after client/CSS changes.

## Review Focus

- Firefox Android/desktop no longer depend on native datalist UI; the same suggestions work in all browsers.
- Option updates preserve the input draft/value/dirty state and update the existing list without firing value events.
- Keyboard (ArrowUp/Down, Enter, Escape, Tab), pointer/touch selection, blur, and focus behavior are predictable.
- Untrusted SSID values/labels cannot inject HTML/script and are announced with usable combobox/listbox semantics.
- Removed/cleared suggestions leave an ordinary editable input, and the gzipped client delta stays within the hard budget.

---

### Task 1: Implement and test the custom suggestion combobox

**Files:**
- Modify: `app.js`
- Modify: `index.html`
- Modify: `tests/unit/controls.test.js`
- Modify: `tests/e2e-demo/demo.test.js`
- Modify: `tests/showcase/upload-wifi.test.js`

**Interfaces:**
- Keep the call signature `syncTextSuggestions(input, container, field, effectivePrefix, isStatus)` and keep it called from `createField()` and `refreshFieldOptions()` for editable settings text fields only.
- Replace the datalist element with a normal-flow `div` list:
  - id `effectivePrefix + "." + field.key + "-suggestions"`;
  - `role="listbox"`, `hidden` when closed/no options/no matches;
  - rows are `div` elements with `role="option"`, textContent = label (fallback to value), and the option value stored as a DOM property (not interpolated HTML);
  - rows are created safely with `createElement`/`textContent`/property assignment; never `innerHTML`.
- Input ARIA when options exist: `role="combobox"`, `aria-autocomplete="list"`, `aria-expanded="false|true"`, `aria-controls="<list id>"`, and `aria-activedescendant` for the active row. When options are cleared or the field is status/non-settings, remove those ARIA attributes and the list element. Do not overwrite a developer-supplied `list` attribute.
- Behavior:
  - On focus and `input`, filter options by case-insensitive substring of either value or label; an empty input shows all options. Open/filter only while focused and matching rows exist.
  - On options updates, rerender rows in the **same list element** even when the option array is unchanged. Preserve the input value/draft, dirty/in-flight state, and do not dispatch `input`/`change`.
  - Pointer/touch selection uses `pointerdown`, calls `preventDefault()` to keep focus, sets the input value to the option value, dispatches a bubbling `input` event (for UI/draft updates, not apply), closes the list, and keeps the input focused.
  - Keyboard: ArrowDown/ArrowUp open/move the active option (wrap or clamp deterministically), set `aria-activedescendant`/`aria-selected` and scroll the active row into view; Enter selects the active option; Escape closes; Tab closes without preventing focus move.
  - Blur closes the list. Clicking outside/removing options closes it safely.
  - No suggestion list for status text fields, plain text fields with no options, or invalid options.
- CSS in `index.html` inline `<style>`: `.prsl-suggestions` normal-flow panel with border/background using Pico/Jade variables, max-height + overflow-y, touch-friendly option padding, hover/active/selected styles, works in light/dark and narrow mobile layouts. Keep the CSS gzipped delta minimal.

- [ ] **Step 1: Update/add failing unit tests in `tests/unit/controls.test.js`.** Replace datalist expectations with listbox/combobox expectations and add:
  - safe rendering of an option value/label containing `<img src=x onerror=...>` (assert `textContent` and no injected element);
  - focus opens all options, typing filters by value and label, empty input shows all;
  - pointerdown selection sets the value, dispatches one input event, hides the list, keeps focus, and does not mark dirty/apply;
  - keyboard ArrowDown/ArrowUp + Enter selects, Escape hides, Tab hides;
  - options patch rerenders rows in the same list element even for identical options, preserves draft/dirty/pending;
  - clearing options removes list + ARIA; recreating restores them;
  - status/plain text fields do not get a combobox/listbox;
  - existing options-patch in-flight/busy behavior remains unchanged.
  Run `npm run test:unit` and confirm these tests fail against the current datalist code.

- [ ] **Step 2: Update failing browser expectations in `tests/e2e-demo/demo.test.js` and `tests/showcase/upload-wifi.test.js`.** Replace datalist mutation/count selectors with the listbox/option selectors while keeping the repeated-scan refresh checks. Add one browser test covering focus/filter/pointer or keyboard selection in the demo flow.

- [ ] **Step 3: Implement the combobox in `app.js` and minimal styles in `index.html`.** Remove all `<datalist>` creation/attribute handling; keep the public options-update paths unchanged. Optimize for gzipped size (`function` style, small helpers, no extra libraries).

- [ ] **Step 4: Run the focused test suites.**

```bash
. ~/.nvm/nvm.sh
export PATH="/config/.nvm/versions/node/v24.17.0/bin:$PATH"
npm run test:unit
npm run test:e2e:demo
npm run test:e2e:showcase
```
Expected: PASS.

- [ ] **Step 5: Build and check the hard budget before committing.**

```bash
npm run build
for f in index.html app.min.js pico.jade.min.css; do
  printf '%s ' "$f"; gzip -9 -n -c "$f" | wc -c
done
```
Pre-change baseline: `index.html` 2315, `app.min.js` 9841, `pico.jade.min.css` 11141 (total 23297). After-change total must be **≤ 24321 bytes** (delta ≤ 1024), with a stretch target of ≤ 24065 bytes (delta ≤ 768). If over, shorten/optimize the implementation or CSS until within budget; do not merge over budget.

- [ ] **Step 6: Commit.**

```bash
git add app.js index.html app.min.js src/prsl_assets.c src/prsl_assets.h \
  tests/unit/controls.test.js tests/e2e-demo/demo.test.js tests/showcase/upload-wifi.test.js
git commit -m "feat: render accessible text suggestion combobox"
```

---

### Task 2: Update docs, remove obsolete datalist guidance, and verify

**Files:**
- Modify: `examples/demo/README.md`
- Modify: `examples/wifi/README.md`
- Modify: `docs/release/0.12-hardware.md` only when writing the hardware record later

**Interfaces / required behavior:**
- Docs describe the built-in suggestion list as working in all major browsers and always allowing manual SSID entry.
- Remove the “native datalist/Firefox limitation” statements and the split-picker “Alternative without datalist” recipe from `examples/wifi/README.md`; the focused example stays a single editable SSID field.
- Update `examples/demo/README.md` to remove the Firefox datalist caveat.
- Keep AP/Save/Join/password semantics and the shared scan formatter docs unchanged.

- [ ] **Step 1: Update both READMEs.**
- [ ] **Step 2: Run the full relevant verification.**

```bash
npm run test:native
npm run test:unit
npm run build
python3 -m pytest -q test_server
npm run test:e2e
npm run test:e2e:demo
npm run test:e2e:showcase
pio run -d examples/demo
pio run -d examples/wifi
pio run -d tests/pio_smoke
python3 scripts/check_demo_schema.py
```
Expected: all pass; `git diff --exit-code app.js app.min.js` is not applicable because client changed, but rerun `npm run build` and confirm no further diff after the build. Reconfirm gzip total is within budget.

- [ ] **Step 3: Commit.**

```bash
git add examples/demo/README.md examples/wifi/README.md
git commit -m "docs: describe built-in browser-neutral suggestions"
```

---

### Task 3: Reflash and re-run the Wi-Fi hardware checks

**Files:**
- Uses: `docs/superpowers/plans/2026-12-23-hardware-verification.md`

- [ ] Rebuild/reflash `examples/wifi` `esp32s3` to `/dev/ttyACM0` with the new client assets embedded.
- [ ] Recheck Scan suggestions on the host browser (including focus/filter selection and manual entry), Save vs Join, authentication failure copy, cooldown/mutual exclusion, Reset/Reboot behavior, and password masking.
- [ ] Record the result in `docs/release/0.12-hardware.md` when the hardware gate completes.
