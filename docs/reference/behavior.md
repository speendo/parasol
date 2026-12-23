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
configuration. If firmware never marks dirty, Save never appears.

Save runs after all field `on_set` callbacks accept the current values. The
`on_save` callback reads the applied values (for example with `prsl_get` or
typed getters) and persists them. On `ESP_OK`, Parasol clears dirty and pushes
the settings update. On failure, dirty remains set and the browser receives a
failure response. Save does not automatically apply pending browser drafts:
the browser settles/queues applicable edits through the normal apply path.

Reset has two distinct entry points:

- The Reset action calls the registered `on_reset` callback, which reloads
  persisted values into the applied store with `prsl_set_*`. On success,
  Parasol clears dirty and pushes the update. If no `on_reset` callback was
  registered, Reset is hidden.
- `prsl_reset()` re-runs each field's `on_get` callback, replaces the applied
  values, pushes the settings payload, and clears dirty. It does not call
  `on_reset`.

Reboot calls the optional `on_reboot` callback after confirmation. Normally the
callback cleans up and calls `esp_restart()`; `prsl_stop()` is not required for
a reboot.

If an application button needs to persist values itself (for example a “save
and restart” action), prefer the normal Save action. A custom save handler is
responsible for settling pending applies, reusing the normal validation and
persistence path, clearing dirty only after every dirty value was saved, and
leaving dirty set on failure or partial saving.

---

## Buttons and replaceable options

Buttons are one-shot actions, not settings. They have no value and never enter
dirty tracking, Save, Reset, apply/sync, value updates, or status. Their
registration order interleaves with fields in the group snapshot. The page
renders and updates them in place, and the device enforces availability:
unknown buttons return `404`, disabled or currently executing buttons return
`409 Button unavailable` even if another tab still shows them as enabled.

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

Field `on_get`/`on_set`, upload callbacks, Save/Reset/Reboot callbacks, and
button `on_press` handlers run in the context of the HTTP/AsyncTCP request that
invoked them. Keep them brief and non-blocking; long work belongs in the main
loop or an application task, with progress reported through messages or
runtime updates. Do not call `prsl_stop()` from any of those callbacks.

`prsl_stop()` is a shutdown call from the main task at a quiet moment, never a
reboot step. Once teardown starts, the stopping guard rejects new HTTP work
with `503 Stopping`; the library closes WebSocket clients, removes the WS
handler, stops the server, aborts any active upload exactly once, and frees
the store. Callbacks must not assume the server or WebSocket remains alive
during teardown. The AsyncWebServer object is caller-owned; call
`server->reset()` before re-initializing on the same object.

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
