# Release roadmap and 0.11.0 scope

Date: 2026-12-20
Status: approved (2026-12-20)

## Why

The 0.11 demo, preview, showcase, and client work is merged. Before cutting the
next release, we need an honest release boundary: what ships in 0.11.0, what
waits, and what we promise users about stability. The release should let people
try the demo, read clear usage/install docs, install from GitHub, and trust the
project without overstating long-term guarantees.

## Release shape

| Release | Focus |
|---|---|
| 0.11.0 | GitHub release, docs/install pass, stability statement, drift audit, small presentation cleanup, Pages deployment |
| 0.12.0 | Reviewed method reference for users/agents; agent skill file for adopting Parasol |
| 0.13.0+ | Landing page, PARASOL expansion/positioning, logo, broader onboarding experiments |

The classic-ESP32 hardware session is not planned for 0.13; the 0.11 hardware
gate is satisfied by ESP32-S3 verification (see `docs/release/0.11-hardware.md`
and `docs/BACKLOG.md`). The sticky top bar is only opportunistic for 0.13.

## 0.11.0 scope

### Stability statement

We strive for stability, but do **not** guarantee it yet. Parasol is pre-1.0:

- `0.Y.0` minor releases may include breaking wire/API changes when required by
  a bug, quirk, or correctness fix.
- `0.Y.Z` patch releases are for fixes and should not intentionally break the
  wire/API.
- Any breaking change is called out in `CHANGELOG.md` and the upgrade notes;
  wire/API churn is avoided when a compatible fix is reasonable.

Document this concisely in `README.md` (and link from `API_REFERENCE.md` /
`WS_PROTOCOL.md` if useful), replacing the backlog's “freeze the public API/wire
format” wording with “strive for stability; documented changes when needed”.

### Drift audit

Audit user-visible drift across the three demo implementations plus the shared
references:

- `examples/demo/src/main.cpp` (demo firmware)
- `test_server/demo_schema.json` + `test_server/demo_profile.py` (shared demo
  preview schema and behavior)
- `showcase/mock.js` (static showcase messages and behavior)
- `test_server/main.py` default fixture (e2e schema, must remain functionally
  unchanged)
- Docs examples: `README.md`, `examples/demo/README.md`,
  `API_REFERENCE.md`, `WS_PROTOCOL.md`, `docs/reference/field-format.md`

Check at least: group/field labels, help text, options, defaults, attrs,
user-facing messages, and spelling consistency. Normalize visible copy to
**“Wi-Fi”** (e.g. default fixture and field-format examples currently say
“WiFi”). Preserve schema key IDs and wire behavior. `scripts/check_demo_schema.py`
still checks IDs/labels/types; expand or add a manual parity checklist where
metadata cannot be parsed automatically. Keep `test_server/demo_schema.json`
and the default test-server schema unchanged unless a visible typo fix is
explicitly needed (no behavior changes).

### Docs and install path

- Make the path clear: try the [static showcase](https://speendo.github.io/parasol/demo/)
  → run the demo preview / test server → install from GitHub → use the demo and
  API/WS references.
- Update README install URLs from `v0.9.0` to `v0.11.0` when the tag exists.
- Add concise upgrade notes for 0.10 → 0.11 (UI/status dialog/upload flow,
  demo/showcase, wire/API changes if any).
- Document the Arduino IDE limitation briefly; full recipe/PlatformIO Registry
  stays in 0.12+.
- Mark the untagged 0.10 release gates as superseded by 0.11.0 rather than
  retroactively tagging `v0.10.0`; point URLs at `v0.11.0`.

### Presentation

- Add the small nav divider between the logo row and links and verify desktop
  and narrow layouts.
- Do not add a sticky top bar.

### Release mechanics

- Bump `library.json` to `0.11.0`; move `CHANGELOG.md` Unreleased entries under
  `## 0.11.0`.
- Verify the GitHub release tarball built by the tag workflow excludes
  `tests/`, `.pio/`, `.venv`, `_site/`, etc. (local packaging check).
- Push `main`, enable GitHub Pages (Source: GitHub Actions), verify the showcase
  and tag workflow.
- Tag `v0.11.0`, push the tag, verify the GitHub Release and tarball URL.

## 0.12.0 direction

- **Reviewed method reference:** rewrite/verify the usage/reference docs so a
  user or agent can learn how to adopt Parasol quickly: schema, callbacks,
  lifecycle, uploads, wire protocol, examples, pitfalls.
- **Agent skill file:** a skill describing how to use Parasol (when to choose
  it, registration/lifecycle, callbacks, assets, build/test recipes, common
  mistakes).

These are adoption-enablement work, not required for the 0.11 GitHub release.

## 0.13.0+ direction

- GitHub landing page that explains what Parasol is, what it is not, and routes
  visitors to showcase/demo/docs.
- Keep the name **PARASOL** if possible. The current expansion names Pico.css
  (deprecated) in the initial “P”; revisit the expansion/backronym later and
  replace the outdated word if needed rather than renaming the project. Any
  wording change should be evaluated separately from the 0.11 release.
- Logo: SVG of a parasol mushroom with stylized conducting traces.
- Onboarding experiments: starter template, screenshots/GIF, example gallery,
  versioned docs, migration guide.
- PlatformIO Registry publishing and account setup; full Arduino IDE
  dependency/build recipe; expanded stability/semver/deprecation essay.
- Sticky top bar only if it becomes a low-hanging improvement.

## Non-goals for 0.11.0

- PlatformIO Registry publishing and account setup (0.13+; GitHub tarball is
  the install channel for 0.11).
- Full Arduino IDE dependency/build recipe.
- Full stability/semver/deprecation essay.
- Classic-ESP32 hardware session (waived; ESP32-S3 verification recorded).
- Sticky top bar / larger visual redesign.
- Rename/logo/landing page.

## Approaches considered

1. **Release-ready GitHub 0.11 (chosen):** stability statement + drift audit +
   docs/install/upgrade + small nav polish + release/Pages/tag; defer registry
   publishing and expanded docs. Meets the user goals quickly and keeps the
   release self-contained.
2. **Full ecosystem 0.11:** also publish to PlatformIO Registry and write the
   full stability essay and Arduino recipe. More complete distribution, but
   adds external account work and delays the release.
3. **Quick tag:** bump/version/tag only. Fastest, but fails the goals for clear
   docs and confidence in stability.

## Open decisions left to the builder

- Exact wording and location of the stability statement (README section plus
  references).
- How much of the drift audit can be automated versus a checklist in `docs/`.
- Whether the release tarball check is a script/test or a documented manual
  check.
- Changelog structure for the 0.11.0 section and exact upgrade-note wording.
