# Message row, server-change dialog, and demo polish

Date: 2026-12-17
Status: approved (2026-12-17)
Target release: 0.11 preview/client work (0.10.0 is frozen)

This spec supersedes the transient-message rendering, external-change
notification, conflict-prompt, and same-tab upload prompt behavior described in
older specs. It is implemented by
`docs/superpowers/plans/2026-12-03-demo-messages-and-preview-polish.md`.
Historical spec bodies stay unchanged; dated addenda point here.

## Why

The preview and client message UI mixed a banner, a status bar, and
Load/Keep/conflict buttons. Reviewing the demo should show honest status,
errors, and server changes without a misleading upload prompt or a changing
layout.

## Status row

- Replace `#status-bar` with a footer row `#status-row`:
  `[icon] [message] [×]`.
- `#status-row` is a 3-column grid: the icon column is fixed and the icon is
  `aria-hidden="true"`; the close button is fixed in the top-right column so it
  does not move with message length; the message wraps in the middle column.
- `#status-row[data-level]` is `info`, `warning`, or `error` while text is
  present; the row has `hidden` and no level when empty.
- Accent (icon colour), left border, and a subtle tinted callout surface use
  the semantic level token (`--prsl-info-color`, `--prsl-warning-color`,
  `--prsl-danger-color`). The callout follows Pico's blockquote shape: a
  `.25rem` left border, padding, and `--pico-border-radius`; the surface mixes
  a 10% level tint into `--pico-background-color`. Message text stays neutral
  (`--pico-color`). Tokens use `light-dark()`.
- Icons use emoji presentation consistently: Info `ℹ️`, Warning `⚠️`, Error
  `❌` (red cross). The glyph colour comes from the emoji font; the border and
  tinted background follow the level CSS token (so a customized danger colour
  changes the callout but not the emoji itself).
- `--prsl-info-color: light-dark(#0b6bcb, #79c0ff)` is added to `index.html`.
  Warning/danger tokens remain as already defined. `colors` in
  `parasol_config.json` can override any of them. Do not use palette names or
  `--pico-color-red`.
- `#status-live` (always present, visually hidden, `role="status"`) carries
  plain words: `Info: …`, `Warning: …`, `Error: …`. The icon is visual only.
- `#status-dismiss` keeps its existing ghost/circular button styling, lives
  inside the row, and calls `clearStatus()`.
- `setStatus(level, text)` replaces `setStatus(text, color)`:
  - unknown/missing level falls back to `info`;
  - missing/empty text hides the row, clears the icon/text/live region, and
    hides dismiss;
  - reboot, HTTP/WS errors, rejections, and `type:"message"` all use it;
  - `showMessage(level, msg)`, `showError(msg)`, and `clearStatus()` wrap it.
- No new UI library, toast framework, inline-SVG set, or icon font. Blades Pico
  has no status/toast component; this is a small custom grid using its spacing
  and semantic tokens.
- Blades Pico's modal/table/button components are used for the dialog below.

## Server-change dialog

- Replace `#server-changed`, `#notif-*`, the top banner, and all
  `showExternalNotification` / `showConflictPrompt` / `hideNotification` /
  `pendingConflicts` logic with a native
  `<dialog id="server-dialog"><article>`.
- Markup contains `#server-dialog-title`, a native table
  (`#server-dialog-table`) with `Field | Yours | Server`, and
  `#server-apply` (Apply server) / `#server-keep` (Keep mine) in a
  `<div role="group">`.
- Every push that leaves at least one differing field opens the dialog. It does
  not distinguish "idle external change" from "collision"; the table lists the
  union of differing fields.
- A row is one flattened field:
  `{ key: "group.field", label, local, server }`. Rows include only fields
  where `String(local) !== String(server)`. `local` is read from the form with
  `readFormValue`, and `server` is the latest pushed applied value. On later
  pushes:
  - keys absent from a partial push keep their existing row/server value;
  - keys present use the latest pushed value;
  - a row is dropped when local and server now match;
  - the table updates live;
  - when no rows remain, the dialog closes itself.
- Password fields (`field.type === "password"`), including fields other than
  `wifi.password`, render `********` in both value columns. Comparisons use the
  underlying values; table cells always use `textContent` (no HTML injection).
- Buttons are all-or-nothing with no per-row choice:
  - **Apply server** writes the server value only for the table's rows:
    update each field's AV/opts, repopulate that widget, set `lastSent` and the
    matching `baseline` entry (never call whole-form `setBaseline()`), then
    close. Other local edits (for example a lower-down Brightness change) stay
    dirty and visible.
  - **Keep mine** sends the current form value for each row via the normal WS
    `apply` path (`sendToServer`), skipping file fields, then closes; it never
    directly mutates the AV shadow. Other local edits are not sent.
- When the dialog closes because its last row resolved to equal the local
  value, sync only the resolved keys (`field.opts.value`, widget,
  `lastSent`, `baseline`) so other local edits are preserved.
- When a push produces no differing rows and no dialog is open (coincidental
  sync, e.g. the server value already equals the form value), keep the
  existing silent `applyAV(); syncLS()` behavior.
- Preserve the existing `resetInProgress` silent reset path; a Reset broadcast
  must not open the dialog.
- Esc (`cancel` event) and backdrop clicks do not dismiss the dialog. Register
  the cancel `preventDefault` listener once. Do not add a backdrop-close
  handler.
- **Save gate:** `updateUI()` sets `btnSaveApply.disabled = !showBtn ||
  serverDialog.open`. The dialog calls `updateUI()` after opening/closing so
  Save stays disabled while open and re-enables after Apply/Keep. Programmatic
  Save is also a no-op while the dialog is open (`handleSaveApply()` guard), so
  the disabled attribute is not the only defense.

## Same-tab upload suppression

The deferred option A from `2026-11-29-demo-example-design.md` becomes active.
Other tabs never set the flag and still get the server-change dialog.

- `ownUpload = { key: "file.notes", snapshot: serialize(), label: <current
  file-field AV value> }` or `null`. `key` is the file field's store key.
- Set it in `startUpload()` before the upload POST.
- The server broadcasts settings while `_meta.uploading` is true and in the PUT
  `finally` block before the upload commits. Those intermediate pushes contain
  the file field with its **old** label/value. They must not consume
  `ownUpload`.
- On a settings push, look up the pushed file field for `ownUpload.key`:
  - key absent from a partial push: leave `ownUpload` set;
  - pushed file field value still equals `ownUpload.label`: ignore it (upload
    lifecycle broadcast); leave `ownUpload` set;
  - pushed file field value differs from `ownUpload.label`: the upload has
    completed, so consume the flag:
    - if `serialize()` still equals `ownUpload.snapshot`: suppress the dialog,
      call `updateAV(data)` first, then `applyAV(); syncLS()`, adopt the
      pushed dirty flag (so Save remains visible), clear `ownUpload`;
    - otherwise (the form was edited while uploading): clear `ownUpload` and
      take the normal dialog path so the edit is preserved and shown.
- On upload abort, failure, timeout, or any `finishUpload()` result other than
  `'Uploaded'`, clear `ownUpload`. Success leaves it for the matching push.
- Successful upload copy: `notes.txt uploaded — Save to keep` (no Load/Keep
  wording).

## Demo controls and preview schema fixes

Detailed in the dated `2026-11-29-demo-example-design.md` addendum. Summary:

- `Demo` settings group with `level` radio (`none|info|warning|error`, default
  `none`), `text` (default `Test message`), and `change` checkbox (default
  false). On Save, emit the selected message while a level is selected; keep
  the level selected. With `change` checked, reset it to `false` before the
  snapshot, snapshot the old email and false checkbox, then change
  `owner.email` to a unique `changedN@example.com` and emit an info message.
  The push opens the dialog showing both the email row and the checkbox reset
  to false; Apply server accepts both, and the next Save is clean unless the
  box is checked again. The simulated change leaves the demo dirty (Save stays
  available for another `changedN` value); Reset restores the pre-simulation
  snapshot (old email, unchecked box) and clears dirty.
- Uptime help `Refreshed every 3 seconds`.
- Phone pattern `[0-9+()\-]{7,20}` (hyphen escaped for JS `v`-mode pattern
  parsing), `inputmode=tel`, `maxlength=20`, placeholder `+1 555 0100`.
- Mocked RSSI drifts within `-58..-52` per status tick while Connected and
  remains `0` when Idle or Failed.

## Supersedes

- `2026-06-18-unified-settings-design.md`: external/conflict notification bar
  and Load/Keep/Keep-all-local/Accept-all-server flow (the state machine's
  ack-correlation replacement is otherwise unchanged).
- `2026-07-16-audit-fixes-design.md`: Keep-local button behavior → dialog
  Keep mine; the "only conflicting fields, not the whole form" rule is
  preserved.
- `2026-07-18-variable-architecture-design.md`: Keep/notification handler →
  dialog Keep mine via WS apply; the read-only AV rule is preserved.
- `2026-11-10-file-upload-design.md`: file label updates stay silent; same-tab
  completed uploads apply silently via `ownUpload`; the old external-change
  notification/conflict prompt no longer exists.
- `2026-11-11-client-ack-correlation-design.md`: Load/Keep bar and conflict
  prompt → server-change dialog; silent sync and per-key bookkeeping remain.
- `2026-11-13-prsl-message-design.md`: `#status-bar` / icon-prefix text and
  warning/error colors → status row with semantic level tokens and plain-word
  `#status-live`.
- `2026-11-15-0.10-message-followups-design.md`: status bar/dismiss layout →
  status row with close inside the row; live-region and dismissal behavior are
  preserved.
- `2026-11-29-demo-example-design.md`: preview file round-trip prompt and
  Load/Keep copy, plus the Demo group, schema fixes, and upload copy.
- `2026-12-17-blades-css-design.md`: `app.js` passing inline token colors to
  `setStatus` → level tokens selected by CSS `data-level`; status bar becomes
  the status row. The no-toast/no-framework and configurable-token decisions
  stay.

Historical bodies are not rewritten; each listed spec receives a dated
addendum pointing here.
