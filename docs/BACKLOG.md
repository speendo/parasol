# Parasol Backlog

Living list of open work. Dated specs and plans under `docs/superpowers/` are
historical records; this file is the current source of truth for what is still
outstanding. Add items here instead of leaving them buried in prose.

Legend: `[ ]` open · `[~]` in progress · `[x]` done · `[-]` dropped/superseded

Last updated: 2026-12-25

## 0.10 scope

Design: `docs/superpowers/specs/2026-11-13-0.10-scope-design.md`.

Release sequence:

1. **0.7.0** — architectural decisions + asset generator fix.
2. **0.8.0** — generic file upload.
3. **0.9.0** — client echo-correlation fix (wire change). Merged to `main`
   and tagged `v0.9.0` locally, README install URLs updated. The tag and
   `main` are not pushed yet; the README URLs resolve only after the push.
4. **0.10.0** — after the correctness, message, secure-example, hardware,
   and release items below. Superseded by 0.11.0; there is no retroactive
   `v0.10.0` tag (see 0.10 release gates below).

The 0.10 code work is split into branches. Each branch carries its own
sub-spec and is based on `main` after the scope docs landed.

| Branch | Sub-spec | Status |
|---|---|---|
| `feature/0.10-correctness` | `2026-11-13-0.10-correctness-design.md` | [x] merged |
| `feature/0.10-message-api` | `2026-11-13-prsl-message-design.md` | [x] merged |
| `feature/0.10-secure-example` | `2026-11-13-secure-example-design.md` | [x] merged |
| `docs/future-endpoints-actions` | `2026-11-13-endpoints-actions-design.md` | [x] design only, merged |

### 0.10 code work

- [x] **Save-handler `err` initialization.** On the rare `buf == NULL`
  (out-of-memory) fallback, the 400 response currently sends an uninitialized
  buffer. Initialize a real message and return 500. Branch:
  `feature/0.10-correctness`.
- [x] **Bound sync recovery when a reply omits a key.** If a sync reply lacks
  a key the client is recovering, drop that key instead of re-arming another
  sync. Measured +11 gzip bytes. Unit test. Branch: `feature/0.10-correctness`.
- [x] **`prsl_stop()` contract + stopping guard.** Document that it is a
  shutdown call, not a reboot step:
  - call from the main task (`setup()`/`loop()`) at a quiet moment,
  - never from `on_save` / `on_reset` / `on_reboot` / `on_upload`,
  - a reboot uses `esp_restart()` and does not need `prsl_stop()`,
  - an orderly shutdown may set a flag in `on_reboot` and stop+restart from
    the main loop,
  - a restart on the same server object needs `server->reset()` before
    re-registering, per `API_REFERENCE.md`.
  Add a stopping flag so new requests are rejected once teardown begins.
  Branch: `feature/0.10-correctness`.
- [x] **`prsl_message(level, message)`.** Broadcast a transient user message
  with INFO / WARNING / ERROR levels. Wire:
  `{"type":"message","level":"info|warning|error","message":"..."}`. The
  client adds `ℹ️` / `⚠️` / `✖️` and colors warning/error. Protocol failures
  keep using `type:"error"`. Branch: `feature/0.10-message-api`.
- [x] **`examples/secure` cookie lock.** Login/logout pages, shared password,
  in-RAM session token, `HttpOnly; SameSite=Strict` cookie, header-time guard
  handler covering the page, assets, API, uploads, and the WS handshake before
  any body callback runs, `Origin` check, HTTPS caveat, availability/DoS
  caveat. Cookie matcher host-tested; compile-checked in CI. Branch:
  `feature/0.10-secure-example`.
- [x] **`prsl_disconnect_clients()`.** Wire-neutral library call that closes
  every open WebSocket by snapshotting client ids first (the server’s
  `close()` can erase the live list). The secure example calls it on a
  successful login and on an authenticated logout, so a replaced session
  cannot keep sending `action:"apply"`. Returns `ESP_ERR_INVALID_STATE` when
  the WS is not started. Branch: `feature/0.10-secure-example`.
- [x] **Reconnect-while-dirty e2e test.** Verify a reconnect with unsaved
  edits re-sends only values that differ from the device and keeps the rest.
  Add to `feature/0.10-correctness` if it fits naturally.
- [x] **Busy-state failure test.** Cover that `aria-busy` clears when Save
  fails, not only when it succeeds. Add opportunistically; the behavior is
  already correct in `handleSaveApply()`.
- [x] **Client fixes for the demo.** Clear the reconnect error when the socket
  opens, keep the range readout in sync when a value is populated, block Save
  while the `#server-changed` prompt is open, and reconnect once after a
  reboot. See `docs/superpowers/specs/2026-11-29-demo-example-design.md`
  ("Client fixes"). Branch: `feature/0.10-client-fixes`.

The demo example, test-server preview, and static showcase are 0.11 work:
`docs/superpowers/specs/2026-11-29-demo-example-design.md`.

### 0.10 release gates

These are not code branches. They run after the code is feature-complete.

- [-] **Real-hardware verification.** Superseded by 0.11.0. There is no
  retroactive `v0.10.0` tag; install URLs point at `v0.11.0`.
- [-] **Release checklist/docs.** Superseded by 0.11.0. There is no
  retroactive `v0.10.0` tag; the README migration note is carried under 0.11
  upgrade notes and install URLs point at `v0.11.0`.

## 0.11.0 gates

Design: `docs/superpowers/specs/2026-11-29-demo-example-design.md`.

- [x] **Demo preview and client work.** Blades CSS/colors, footer status row,
  server-change dialog, same-tab upload suppression, Demo message/server-change
  controls, and preview schema fixes are merged.
- [x] **Demo firmware and drift guard.** `examples/demo` implements the frozen
  schema (19 settings fields in 6 groups + 8 Device status fields), NVS/LittleFS,
  Wi-Fi retry/masking, mono/RGB LED, serial console, and the Demo contract;
  `scripts/check_demo_schema.py` compares its registrations to
  `test_server/demo_schema.json` in CI, which also builds the example.
  README: `examples/demo/README.md`.
- [x] **Demo hardware verification.** The 0.11 gate in
  `docs/release/0.11-hardware.md` was satisfied by ESP32-S3 verification on
  2026-12-20; the classic-ESP32 session is waived because only board-specific
  pin-safety rules differ and those are covered by the frozen schema and
  optional `env:esp32s3` build.
- [x] **Static showcase.** `showcase/mock.js`, `scripts/build_showcase.py`,
  the Pages workflow, and the showcase Playwright tests are in place from the
  shared schema. One-time deployment setup: Settings → Pages → Source: GitHub
  Actions; deployment is pending until that is enabled on `main`.
- [x] **Stability promise.** Pre-1.0 policy documented in README: aims for
  stability; wire/API changes only when needed and documented.
- [x] **Distribution (GitHub release path).** GitHub release tarball/tag is the
  0.11 install channel; README URLs point at `v0.11.0`. PlatformIO Registry
  publishing/account setup, full Arduino IDE recipe, and expanded stability
  essay move to 0.13.
- [x] **Presentation pass.** Inline nav divider added; sticky top bar
  deferred.

## 0.12.0 gates

- [x] **Reviewed method reference.** Canonical `API_REFERENCE.md` plus focused
  behavior, configuration, field-format, protocol, quick-start, and upgrade
  guidance.
- [x] **Agent skill file.** Portable `skills/parasol/SKILL.md`, README install
  paths, packaged offline docs, and ESP32 compile smoke fixture.
- [x] **Buttons and replaceable choices.** Server-owned buttons,
  `prsl_add_field_opts()` validation, runtime `prsl_set_field_options()`,
  ordered group controls, and client suggestion combobox.
- [x] **Wi-Fi recipe and demo parity.** Focused `examples/wifi`, demo Wi-Fi
  Scan/Join parity, and the hardware scan-completion fix (`esp_wifi_scan_start`
  + scan-done event).
- [x] **Hardware and packaging gates.** ESP32-S3 verification recorded in
  `docs/release/0.12-hardware.md`; self-describing release package validated;
  client gzip +804 bytes within the 1,024-byte budget.

## 0.13.0 gates

- [x] **Write-only passwords.** `PRSL_PASSWORD` is write-only end to end
  (settings/status/sync/ack `set`, keep/set/null apply and Save, boolean acks,
  bullet sentinel, opt-out Clear, Clear/Save sequencing, example refactors,
  docs, and tests). Spec:
  `docs/superpowers/specs/2026-12-25-v0.13-release-design.md`; footprint:
  `docs/release/0.13-footprint.md`.
- [x] **Cross-origin hardening.** Mutating JSON POST routes require
  `Content-Type: application/json` (`415` otherwise) and `/api/events` rejects
  a present foreign `Origin` with `403`; no CORS/`OPTIONS`; tests and docs
  updated; manual checklist recorded unrun in `docs/release/0.13-hardware.md`.
- [x] **Skill install trim.** `skills/parasol/SKILL.md` resolves a published
  release tag and follows that tag's `README.md`; no hardcoded tag or
  per-platform recipe.
- [x] **Basic example AP password and quick-start security note.**
  `examples/basic` uses `CHANGE-ME-AP`; quick-start covers AP password, no
  auth/plain HTTP, and `examples/secure`; PIO smoke compiles the example.
- [x] **Release packaging and gates.** `library.json` 0.13.0, README install
  URLs, CHANGELOG and upgrade notes, and full native/pytest/npm/PIO gates.
  Hardware verification is not blocking; the tag/push remains a user decision.

## 0.13.1 and 0.13.2 follow-ups

### 0.13.1 distribution and docs follow-ups (patch)

- [ ] PlatformIO Registry metadata/package verification and publishing prep
  (account/publish action remains external).
- [ ] Full Arduino IDE dependency/build recipe.
- [ ] Expanded stability/semver essay.
- [ ] Secure-example build recipe (L7) and proxy `Host`/`Origin` note (L9).
- [ ] `Cache-Control: no-store` plus anti-framing headers (L2/L3) if small and
  non-breaking.
- [ ] Optional gate-order test (L6) if test infrastructure allows.

### 0.13.2 onboarding and landing stretch (patch, only after core is green)

- [ ] Landing page/positioning copy (no logo work).
- [ ] Starter template.
- [ ] Example gallery with screenshots/GIF.
- [ ] Versioned docs and migration guide.

Keep the PARASOL name; revisit/replace the outdated Pico.css word in the
expansion rather than renaming. Logo/visual identity work, sticky top bar
(only if low-hanging), and classic-ESP32 hardware session are not planned here;
stretch items that add a library feature or wire change move to a minor
release instead.

## Later (not scheduled)

Design: `docs/superpowers/specs/2026-11-13-endpoints-actions-design.md`.

- [ ] **Independent `/user` and `/admin` endpoints.** Per-endpoint store,
  dirty flag, callbacks, WebSocket, upload state, runtime API, and auth at the
  endpoint boundary. Use the “two separate rooms” model (model C), not a
  filtered view of one global store.
- [ ] **`prsl_add_action()`.** One-shot actions (factory reset, calibrate,
  format) as actions, not settings fields. Needs its own confirmation
  semantics.
- [ ] **Endpoint-level auth.** Cookie/session gate per endpoint; app owns
  credentials, Parasol owns the gate. Revisit after the endpoints refactor.

### Size-reduction candidates

Measured opportunities for later size passes; not scheduled for 0.12.

- [ ] **Remove auto-derived group-label fallback.** On 2026-12-23, removing
  `labelFromKey` and its two call sites from `app.js` measured **147 raw /
  73 gzip bytes** smaller in `app.min.js` (`gzip -9 -n -c`: 31,452 → 31,305
  raw; 10,500 → 10,427 gzip). Firmware savings are negligible because Parasol
  never derived labels; the browser did. Requires making the group `label`
  mandatory (breaking API/wire expectation) and updating client/tests/docs.

### Secure example follow-ups

Design: `docs/superpowers/specs/2026-11-18-secure-example-followups-design.md`.

- [ ] **HTTP response hardening (L2/L3).** `Cache-Control: no-store` and an
  anti-framing policy for library-served pages/assets. Affects every user;
  needs its own byte-budget and behavior spec.
- [ ] **Automated gate-order test (L6).** Assert the secure example's guard is
  the first handler and the allowlist stays exact. No public handler-list
  accessor today; needs test infrastructure.
- [ ] **Secure example build recipe (L7).** Complete PlatformIO/Arduino
  instructions in the release-docs pass.
- [ ] **Proxy Host/Origin documentation (L9).** A TLS-terminating proxy must
  preserve `Host`, including a non-default public port, for the WS `Origin`
  check.

## Dropped / YAGNI (do not re-open without new evidence)

These were reviewed on 2026-11-13 and deliberately dropped for the current
product: one ESP32, one settings store, trusted LAN, usually one tab.

- [-] **Continue past a rejection on the WS apply path.** The shipped client
  sends one field per apply; Save is deliberately transactional. Abort-on-first
  is the contract.
- [-] **“Server adjusted this” notice.** Replaced by the general
  `prsl_message` channel. Silent transform acceptance stays.
- [-] **Fire-and-forget action field type.** Replaced by the later
  `prsl_add_action` idea.
- [-] **`_meta.v` device-wide version.** Ack correlation + sync recovery already
  cover missed pushes. Revisit only with observed missed pushes.
- [-] **Per-field timeout.** Use the global `ack_timeout_ms`; keep `on_set`
  fast.
- [-] **Server-side last-processed-ticket memory.** Keep the device stateless;
  require idempotent `on_set`.
- [-] **Multi-client review / conflict resolution.** Last-write-wins is the
  model. Keep the reconnect-while-dirty test; do not build merging.
- [-] **Field-level admin-only fields.** Security theater unless the whole UI
  is gated; use the secure example instead.
- [-] **Library-owned auth hooks.** Authentication policy belongs to the
  application. Use the secure example and, later, endpoint-level auth.
- [-] **Upload chunk-size option.** Firmware can buffer in `on_upload`.
- [-] **Filename pattern validation beyond `accept`.** Content checks belong
  in `on_upload`; `accept` is a UX/policy hint.
- [-] **Structured file metadata.** Encode size/checksum in the file label if
  needed.
- [-] **Built-in file-size display.** Use the label or a status field.
- [-] **mDNS discovery.** Application-level feature.
- [-] **Status sub-topics.** Status payloads are small; not worth the protocol.
- [-] **Status history/graphs.** Application-level feature.
- [-] **Client-side accordion merge for settings + status.** Presentation.
- [-] **Client auto-prefixing of status component IDs.** Already implemented
  (`createField` uses the `st-` prefix).
- [-] **Render status fields without destroying settings DOM.** Mostly already
  true: status updates after the first payload only set values. The remaining
  first-payload re-render race is too narrow to justify more code.
- [-] **Native test for the `val_str == NULL` branch.** Stale: that branch no
  longer exists in the code.
- [-] **`WWW-Authenticate` on the secure example's 401 (L4).** A Basic
  challenge can make browsers prompt on API/WS requests; a bare 401 matches
  the spec and the intended UX.
- [-] **Constant-time session-token compare (L8).** The token is 128 random
  bits; timing is not a practical signal. Password timing remains out of
  scope.
- [-] **Special-case 401 for `/api` without a trailing slash (L10).** No route
  exists; the 302 is cosmetic.

## Application-level / examples (not library roadmap)

Useful, but not library features:

- [ ] Export/import settings. Buildable from the existing save/upload paths.
- [ ] File download. Counterpart to upload; application-specific.
- [ ] Optional upload confirmation. UI/UX for destructive uploads.
- [ ] Additional device actions in `#nav-actions`. Covered conceptually by
        the future `prsl_add_action`.
- [ ] mDNS discovery.

## Minor / test hygiene

Low priority. Do these opportunistically, not as release blockers.

- [ ] `.gitignore` has unanchored duplicate patterns (harmless). Leave.
- [ ] `tests/native/check_headers.sh` lacks a trailing newline and is not
  executable (invoked via `bash`). Leave or fix in a chore commit.
- [ ] `alwaysShow` unit test restores its meta tag without `try/finally`;
  `tests/setup.js` clobbers `document.head` (test-only). Leave.
- [ ] Busy-state test covers success but not failure-clearing. Add if touching
  that area; behavior is already correct.
- [x] Nav divider between logo row and links. Presentation pass.

## Resolved / superseded (do not re-open)

- [x] **0.9.0 release.** Merged to `main` and tagged `v0.9.0`; README install
  URLs updated.
- [x] **Client echo-correlation gap** — fixed in 0.9.0 (ack correlation; see
  `docs/superpowers/specs/2026-11-11-client-ack-correlation-design.md`).
- [x] **Test-server fidelity.** The test server sends `_meta.show_reset`; the
  Reset e2e tests pass.
- [x] **Reset button visibility** — fixed in v0.6.4 (`989b6e7`): hidden unless
  `on_reset` is registered. The “Deferred” section in
  `2026-09-02-architectural-decisions-design.md` is stale and kept only for
  history.
- [x] Responsive nav Approach A (flex-wrap) — superseded by
  `2026-09-09-responsive-nav-menu-design.md`.
- [-] `_label` group override — superseded by the group `label` field.
- [-] `/api/system/restart` — implemented as `/api/system/reboot`.
- [-] `/api/firmware/upload` — generalized into the 0.8.0 file-upload field.
- [-] `GET /api/settings`, `POST /api/settings/apply` — removed in 0.6.0;
  re-verify the test server.
- [-] Library-owned auth hooks (per-field) — rejected; see the 0.10 secure
  example and the future endpoint-auth plan.
