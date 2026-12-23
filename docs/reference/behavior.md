# Runtime Behavior and State Model

This reference explains how Parasol moves values between the browser, the
device store, and persistent storage. It complements the function-by-function
definitions in [`API_REFERENCE.md`](../../API_REFERENCE.md) and the wire
messages in [`WS_PROTOCOL.md`](../../WS_PROTOCOL.md).

> Stability policy: see [Stability](../../README.md#stability) in the README.

## Table of Contents

- [Value layers](#value-layers)
- [Apply and acknowledgement](#apply-and-acknowledgement)
- [Dirty, Save, Reset, and Reboot](#dirty-save-reset-and-reboot)
- [Buttons and replaceable options](#buttons-and-replaceable-options)
- [Tasking and teardown](#tasking-and-teardown)
- [Settings metadata](#settings-metadata)

---

## Value layers

Parasol keeps three related values for every setting:

| Layer | Owner | Meaning |
|---|---|---|
| Browser draft / form value | Browser | What the user currently sees and edits. It can differ from the device until the field blurs or changes. |
| Applied value (AV) | Device store | The current value accepted by the device. `on_set` decides whether to accept or transform a browser apply. |
| Persisted value | Firmware callbacks / storage | What `on_save` wrote to NVS or another backing store. `on_get` and reset/reload callbacks restore it into the applied store. |

The browser renders controls, validates browser-side hints, and sends changed
values. Firmware validates, accepts or rejects, enforces permissions and
limits, marks dirty, and decides when and how to persist. A browser-side
`attrs` attribute or hidden/disabled button is presentation, not a security
boundary.

---

## Apply and acknowledgement

When the user changes a field, the browser sends a partial `action:"apply"`
message with a numeric correlation id. The device runs the field's `on_set`
callback and writes the result to the applied store. The device answers with a
`type:"ack"` carrying the values read back from the store after `on_set`
returns — not necessarily the value sent by the browser. The browser adopts
the returned value, so a transform or discard updates the widget, and a
rejected value reverts and remains retryable.

`on_set` must be idempotent: a reconnect or retry can replay an apply. It
should accept by writing back with `prsl_set_val` or a `prsl_set_*` setter,
or write nothing to discard. Returning anything other than `ESP_OK` rejects
the field and aborts the batch at the first rejection; fields before it were
written and fields after it were not attempted. The `ack` reports the current
stored values for all known keys so the client can distinguish unattempted
fields from accepted ones.

The full message shapes, state machine, timeout, sync recovery, and reconnect
rules are in [`WS_PROTOCOL.md`](../../WS_PROTOCOL.md).

---

## Dirty, Save, Reset, and Reboot

`dirty` means applied values differ from persisted values. Firmware marks
dirty with `prsl_set_dirty(true)` — normally inside `on_set` whenever an
accepted value differs from storage — and Parasol clears it after a successful
Save or Reset (and while `prsl_reset` reloads values). The browser shows Save
when dirty is true, unless `always_show_save` is enabled in build-time
configuration. If firmware never marks dirty, Save never appears unless
`always_show_save` is enabled.

When Save is pressed, the browser sends the pending edits in the Save body
(or the serialized settings when dirty has no pending diff). The device runs
each included field's `on_set` callback and then calls `on_save` only if all
body fields were accepted. The `on_save` callback reads the applied values
(for example with `prsl_get` or typed getters) and persists them. On `ESP_OK`,
Parasol clears dirty and pushes the settings update. On failure, dirty remains
set and the browser receives `500 Save failed`. If an `on_set` rejects a field
in the Save body, `on_save` is not called and Save returns `400` with
`on_set rejected group.key`. Fields omitted from a partial Save body do not
have `on_set` called.

Reset has two distinct entry points:

- The Reset action calls the registered `on_reset` callback, which reloads
  persisted values into the applied store with `prsl_set_*`. On success,
  Parasol clears dirty and pushes the update. The Reset button is shown when
  `on_reset` is registered and the form is dirty (or `always_show_save` is
  enabled).
- `prsl_reset()` is a firmware-initiated helper: it re-runs each field's
  `on_get` callback (including status fields), replaces the applied values,
  clears dirty, and pushes the settings payload. Fields without `on_get`
  become `null`, and updated status values are not broadcast until
  `prsl_broadcast_status()` is called. It does not call `on_reset`. Use it for
  reloads initiated by firmware, not for the user Reset button; use `on_reset`
  (or specific `prsl_set_*` updates) when the application needs to choose which
  values change or preserve live status.

Reboot calls the optional `on_reboot` callback after confirmation. Normally the
callback cleans up and calls `esp_restart()`; `prsl_stop()` is not required for
a reboot.

Buttons themselves never persist or reload values. If an application button
needs to persist values itself (for example a “save and restart” action),
prefer the normal Save/Reset flow instead. A custom handler that does this is
responsible for settling pending applies, reusing the normal validation and
persistence path, clearing dirty only after every dirty value was saved, and
leaving dirty set on failure or partial saving.

---

## Buttons and replaceable options

Buttons are one-shot actions, not settings. They have no value and never enter
dirty tracking, Save, Reset, value apply, or status. They are included in full
settings and `action:"sync"` snapshots and updated through `type:"button"`
patches. Their registration order interleaves with fields in the group
snapshot.

The device owns button availability: `prsl_set_button` sets the store's
enabled/disabled state, and the device enforces it. Unknown buttons return
`404`; disabled or currently executing buttons return `409 Button
unavailable`, even if a stale or modified page shows them differently. The
browser's disabled attribute is only a view of that state, and `enabled: true`
is not authorisation. A raw client can send `POST /api/button` at any time, so
firmware must enforce its business rules and asynchronous-work availability in
the handler/state machine and call `prsl_set_button` in parallel so the UI
reflects it. The built-in running guard covers only the synchronous handler
call, not asynchronous work that continues afterward.

A button handler starts work and returns promptly. Later progress or failure
is reported through button state (`prsl_set_button`), option updates, or
`prsl_message`. A handler may read current applied values, including values
applied but not yet saved; pressing a button does not save them or clear dirty
by default. The browser settles in-flight field applies before sending the
button invocation, so a handler does not silently observe an older value.

Replacing options with `prsl_set_field_options` is not a value update. It never
changes the field value, marks dirty, or triggers apply/save. The library owns
the copied option strings and rejects duplicate/invalid updates while leaving
the old list intact. The client updates the existing select, radio group, or
client-rendered text suggestion list in place:

- settings drafts and selections are preserved by value;
- if the selected value disappears, it stays displayed until the user chooses
  another value (no silent first-option selection);
- status options update in place while the device's value remains
  authoritative; a removed status value stays displayed until the device
  changes it;
- text fields remain ordinary editable inputs, so manual entry and hidden
  networks always work when suggestions are empty or absent;
- suggestion rows are rendered with safe DOM creation from untrusted values
  and support keyboard, pointer/touch, and ARIA combobox/listbox behavior.

Initial load and reconnect carry the current option lists. Runtime updates
broadcast a `type:"options"` patch when the WebSocket is running; see
[`WS_PROTOCOL.md`](../../WS_PROTOCOL.md).

---

## Tasking and teardown

`on_get` runs in the caller's task during `prsl_init`/`prsl_reset`. Field
`on_set`, upload callbacks, Save/Reset/Reboot callbacks, and button `on_press`
handlers run in the context of the HTTP/AsyncTCP request that invoked them.
Keep callbacks brief and non-blocking; long work belongs in the main loop or
an application task, with progress reported through messages or runtime
updates. Do not call `prsl_stop()` from any library callback.

`prsl_stop()` is a shutdown call from the main task at a quiet moment, never a
reboot step. It is useful when Parasol is only needed temporarily, such as a
provisioning or setup mode right after power-up: stop it from the main loop
once configuration is complete and continue without the web UI. Once teardown
starts, the stopping guard rejects new HTTP work with `503 Stopping`; the
library closes WebSocket clients, removes the WS handler, stops the server,
aborts any active upload exactly once, and frees the store. Callbacks must not
assume the server or WebSocket remains alive during teardown. The
AsyncWebServer object is caller-owned; call `server->reset()` before
re-initializing on the same object.

---

## Settings metadata

The settings payload carries `_meta` with `dirty`, `show_reset`,
`show_reboot`, and `uploading`. `_meta` is owned by the wire protocol and is
documented in [`WS_PROTOCOL.md`](../../WS_PROTOCOL.md). Uploads also lock Save,
Reset, Reboot, and other uploads with `409` while active; `prsl_is_uploading()`
exposes the same state to firmware, but buttons are not globally locked.

---

## Related references

- [C API reference](../../API_REFERENCE.md)
- [WebSocket protocol](../../WS_PROTOCOL.md)
- [Field array format](field-format.md)
- [Build-time configuration](configuration.md)
- [Quick-start guide](../guides/quick-start.md)
