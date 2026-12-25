# WebSocket Protocol Reference

The WebSocket endpoint at `/api/events` carries settings, status, and transient
messages, multiplexed by a `type` field (server to client) or `action` field
(client to server). The same server also exposes the small HTTP endpoints used
for Save, Reset, Reboot, uploads, and button invocation.

> Stability policy: see [Stability](README.md#stability) in the README.

## Table of Contents

- [Connection](#connection)
- [Server to Client Messages](#server-to-client-messages)
  - [type: status](#type-status)
  - [type: settings](#type-settings)
  - [type: button](#type-button)
  - [type: options](#type-options)
  - [type: ack](#type-ack)
  - [type: message](#type-message)
- [Client to Server Messages](#client-to-server-messages)
  - [action: apply](#action-apply)
  - [action: sync](#action-sync)
- [State Machine Summary](#state-machine-summary)
  - [Recovery and ack_timeout_ms](#recovery-and-ack_timeout_ms)
- [HTTP Endpoints](#http-endpoints)

---

## Connection

- **URL:** `ws://<device-ip>/api/events`
- **Lifecycle:** The browser opens the socket at page load. The server pushes
  status and then settings. On reconnect, the same full status/settings
  sequence is sent again, including current option lists and button entries.
- **Queue policy:** a client whose send queue fills is disconnected rather
  than silently losing messages (`setCloseClientOnQueueFull(true)`). The page
  reconnects with backoff so a stalled reader recovers instead of drifting
  stale.
- **Origin check:** a handshake with a present `Origin` other than exact
  `http://<Host>` or `https://<Host>` (case-insensitive, including a
  non-default port in `Host`) is rejected with `403 Forbidden origin` before it
  reaches the WebSocket handler. Missing `Origin` is allowed for non-browser
  clients; `Origin: null` is rejected.

---

## Server to Client Messages

### type: status

Sent on initial connect and periodically thereafter (for example every three
seconds via `prsl_broadcast_status`). Contains read-only telemetry fields;
status fields are disabled in the browser. Status groups never contain
buttons.

```json
{
  "type": "status",
  "data": {
    "system": {
      "uptime":     ["text", "Uptime",     {"value": "42s"}],
      "fw_version": ["text", "Firmware",   {"value": "v1.2.3"}]
    },
    "network": {
      "mode":       ["select", "Mode",     {"value": "station",
                                            "options": [["station","Station"],["ap","AP"]]}],
      "signal":     ["text", "Signal",     {"value": "-47 dBm"}],
      "connection": ["text", "Connected",  {"value": "yes"}],
      "ap_pass":    ["password", "AP Password", {"set": true}]
    }
  }
}
```

Status password fields are write-only too: opts carry `set` and no `value`,
and status fields never render a Clear control. `clear_disabled` is ignored
for status fields, so `clearable: false` is not emitted there.

### type: settings

Sent on initial connect, reconnect, after a settings push/apply, and as the
reply to `action:"sync"`. Contains the full settings state. Each group object
may have a `label` key and controls in registration order: ordinary fields and
buttons share that order.

Ordinary pushes carry **no `i`**: they are broadcast to every client and carry
no per-client bookkeeping. Only the reply to `action:"sync"` carries the
requester's `i`.

```json
{
  "type": "settings",
  "_meta": {"dirty": true, "show_reset": true, "show_reboot": true, "uploading": false},
  "data": {
    "wifi": {
      "label": "Wi-Fi Setup",
      "ssid": ["text", "SSID", {
        "value": "MyNetwork",
        "attrs": {"required": true, "maxlength": 32},
        "help": "Network name - 1-32 characters"
      }],
      "scan": ["button", "Scan", {
        "enabled": true,
        "variant": "secondary",
        "help": "Find nearby 2.4 GHz networks"
      }],
      "pass": ["password", "Password", {
        "set": true,
        "attrs": {"minlength": 8, "maxlength": 64},
        "help": "Stored - type to replace"
      }],
      "join": ["button", "Join", {
        "enabled": true,
        "help": "Connect using the SSID and password above"
      }]
    }
  }
}
```

Field entries are `[type, label, opts]`; button entries use type `"button"` and
have no `value`. Full entry and opts definitions are in
[`docs/reference/field-format.md`](docs/reference/field-format.md).

**Passwords are write-only:** settings, status, sync replies, pushes, and
reconnect payloads never contain a password's `value`. They carry
`"set": true|false` (true iff the stored value is a non-empty string), plus
`"clearable": false` only for editable settings password fields whose firmware
set `clear_disabled = true`. Status passwords never emit `clearable` and never
render a Clear control. The device store keeps the real secret internally for
`prsl_get()`/`on_save`.

**`_meta`:** the only meta container. It carries:

- `dirty`: server-owned; true when applied values differ from persisted values.
  Drives the Save button (unless `always_show_save` is configured).
- `show_reset`: true when an `on_reset` callback was registered.
- `show_reboot`: true when an `on_reboot` callback was registered.
- `uploading`: device-global; true while an upload is active (set before the
  `META` callback and cleared after the `END`/`ABORT` callback completes),
  present in every settings payload even with no file fields.

`_meta` never appears in status payloads or messages. See
[`docs/reference/behavior.md`](docs/reference/behavior.md) for the ownership
and dirty model.

**`label`:** optional group display title. If absent, the browser title-cases
the group id (for example `gpio` → `Gpio`, `audio_interface` → `Audio Interface`).

### type: button

Sent when firmware changes a button with `prsl_set_button` (or a button entry
changes in a full settings snapshot). The `entry` uses the same
`["button", label, opts]` shape as a settings button entry.

```json
{
  "type": "button",
  "group": "wifi",
  "key": "scan",
  "entry": ["button", "Scanning…", {
    "enabled": false,
    "variant": "secondary",
    "outline": true,
    "help": "Scanning…"
  }]
}
```

The client updates the existing button in place. Button patches never touch
field values, drafts, dirty state, Save, Reset, or status. The device still
enforces availability on invocation; a stale page cannot bypass a disabled or
busy button.

### type: options

Sent when firmware replaces a field's option list with
`prsl_set_field_options`. The complete replacement list is carried in
`options` as `[value, label]` pairs.

```json
{
  "type": "options",
  "group": "wifi",
  "key": "ssid",
  "options": [
    ["HomeNet", "HomeNet (-48 dBm)"],
    ["CafeGuest", "CafeGuest (-67 dBm)"]
  ]
}
```

An explicit `type:"options"` frame is sent for every successful update, even
when the list is unchanged; malformed or rejected updates never broadcast.
The client updates the existing select, radio group, or text suggestion list in
place without changing the field value, draft, or dirty state. A removed
selection stays displayed by value; status values remain device-authoritative.
Text suggestions are for editable settings fields only and never replace the
editable input. See [`API_REFERENCE.md`](API_REFERENCE.md#fields) and
[`docs/reference/field-format.md`](docs/reference/field-format.md).

### type: ack

Sent to the sender of an `apply`, never broadcast. Every apply gets **exactly
one** ack — including no-ops, unknown keys, file fields, and all-rejected
applies. It is written **before** the settings broadcast the apply produces.

```json
{
  "type": "ack",
  "i": 7,
  "d": {"wifi.ssid": "NewName", "wifi.mode": "station", "wifi.pass": true},
  "e": {"wifi.mode": "rejected"}
}
```

- **`i`:** the id of the batch being answered, echoed from the apply.
- **`d`:** decided values, flat `"group.key"` → value. Each value is read back
  from the store after applying, not copied from what `on_set` intended. A
  transform reports the stored value, a discard reports the old value, and a
  field whose `on_set` wrote nothing reports what is stored. Keys that do not
  exist are omitted; omission means “no value to report”. For a password key,
  `d` is a JSON boolean set state (`true` = a non-empty secret is stored,
  `false` = unset), never the secret and never a comparison of secret equality.
  A rejected password (including a rejected clear) reports its current set
  state in `d` and names the key in `e`.
- **`e`:** per-key failures. The current protocol emits `"rejected"`. At most
  one key per batch fails, because both the WS apply path and Save abort on the
  first rejection: fields before the bad one were written, fields after it were
  never attempted, and `d` reports their unchanged stored values.

A rejected key appears in both `d` and `e`: `d` carries the stored value,
`e` carries the failure. The client branches on `e` first. A correlated
rejection is reported only in `e` — no message frame follows. A batch that
reaches an ack but cannot be applied at all (`data` is not an object) gets the
ack and an ERROR message; unparsable input has no readable `i` and gets the
ERROR message alone.

### type: message

Transient user-facing text. Application messages are broadcast to every
connected client; protocol failures are sent to one client. A message is not
stored, carries no `i`, no `_meta`, and no ack.

```json
{"type":"message","level":"info","message":"Settings saved"}
```

```json
{"type":"message","level":"warning","message":"Wi-Fi changed; reconnect"}
```

```json
{"type":"message","level":"error","message":"Missing apply id"}
```

`level` is `"info"`, `"warning"`, or `"error"`; an unknown level renders as
INFO. The browser prefixes `ℹ️` / `⚠️` / `❌`, colors WARNING amber and ERROR
red, and offers a dismiss button. The status bar is a polite live region
(`role="status"`). Protocol failures use this frame for invalid JSON, a
missing/non-numeric apply `i`, invalid `data`, and a `sync` without a numeric
`i`. Text is capped at `PRSL_MSG_MAX` (512 bytes) on the device.

---

## Client to Server Messages

### action: apply

Sent automatically when the user blurs a modified field (text/password/email)
or changes a value (select/range/number/checkbox/switch). Contains only the
changed fields, never the full settings object. Buttons and options are never
part of an apply.

```json
{
  "action": "apply",
  "i": 7,
  "data": {
    "wifi": {
      "ssid": ["text", "SSID", {"value": "NewNetworkName"}]
    }
  }
}
```

**`i` is required and numeric.** It is a positive integer chosen by the client,
meaningful only for the connection that sent it, not a version or device
state. The server echoes it in the `ack`; it is never a precondition for
applying. A missing or non-numeric `i` is a protocol error: the batch is not
applied, nothing is broadcast, and the sender gets an ERROR `type:"message"`.

**Why partial?** Sending only changed fields minimizes wire overhead on the
ESP32. The server merges the partial update into its store.

**Multi-field apply:** a raw client may batch multiple fields under one `i`;
the ack reports every key in the message that the store knows. The bundled
browser sends one apply per field, each with its own `i`.

**Password apply and Save rules:** applies and Save request bodies use the
same entry shape for `password` fields:

| Password entry | Meaning |
|---|---|
| Field omitted, `value` key missing, or `"value": ""` | Keep the stored secret; do not call `on_set` |
| `"value": "newsecret"` (non-empty string) | Set a new secret; `on_set` gets `PRSL_VAL_STRING` |
| `"value": null` | Explicit clear; `on_set` gets `PRSL_VAL_NULL` |
| Any other JSON type | Reject the field/batch as invalid |

Empty string therefore never clears a secret. A password equal to the exact
rendered bullet-mask string (`•`, U+2022, repeated positive-integer
`attrs.minlength` or 8, capped at 256) is reserved/unsupported: the bundled
browser treats it as the untouched stored-password sentinel when `set` is true
and never sends it. The browser also omits password fields from Save bodies
(their applied store value is already decided) and waits for pending/in-flight
password applies before Save.

### action: sync

Requests a full settings payload, for recovery only — it is **not** a polling
mechanism.

```json
{
  "action": "sync",
  "i": 9
}
```

The reply is the standard `type:"settings"` payload sent **to the requester
only**, carrying the same `i`:

```json
{
  "type": "settings",
  "i": 9,
  "_meta": {"dirty": true, "show_reset": true, "show_reboot": true, "uploading": false},
  "data": {}
}
```

Ordinary broadcasts carry no `i`, so a reply is recognized exactly rather
than as “the next push after I asked” — the user can start a new batch before
the reply arrives. The sync id comes from the same per-connection counter as
batch ids, so the two spaces never collide. A `sync` without a numeric `i` gets
an ERROR `type:"message"` and no reply. It mutates nothing and triggers no
broadcast.

---

## State Machine Summary

The browser tracks per-field state to handle concurrent edits, external
updates, and the outcome of its own applies:

| State | Meaning | Browser Behavior |
|---|---|---|
| **Idle** | FV = LS = AV, no batch pending for the field | No action |
| **Local Input** | User changed the field, batch not yet answered | Send FV with a fresh `i`; set inFlight = true |
| **External Update** | Server pushed a value the user has not changed | Open the server-change dialog (`Field \| Yours \| Server`); Apply server writes the shown rows, Keep mine re-sends the form value for those rows |
| **Coincidental Sync** | Server pushed the same value the user was about to send | Silent sync, no dialog |
| **Collision** | User changed the field AND the server pushed a different value | Same live dialog; all-or-nothing Apply server / Keep mine (no per-row choice) |
| **Ack Received** | `type:"ack"` for the batch arrived | Clear inFlight; adopt `d` (which may differ from what was sent) |
| **Rejected** | Ack `e` names the key | Revert to AV, show the rejection, keep the field retryable |
| **Recovering** | Batch timed out; the store's contents are unknown | Ask once with `action:"sync"`, then resend at most once if the store does not hold the sent value |

**Legend:** FV = Form Value (what the user sees), LS = Last Sent (the last value
sent for the field, updated to the decided value on ack), AV = Applied Value
(what the server reports), inFlight = no answer yet for this field.

### Recovery and ack_timeout_ms

A batch with no ack within `ack_timeout_ms` (default **5000 ms**, set via
`parasol_config.json` and rendered as `<meta name="parasol-ack-timeout">`)
enters **Recovering**: the client asks once with `action:"sync"` and resends
at most once per key if the store does not hold the sent value. The ladder is
bounded by one resend per key (the retry's timeout adopts the store value
instead of resending again), at most one sync outstanding, and a terminal sync
timeout after which `recovering` is cleared and typed values are left unsent.

For a password, the sync reply can confirm only set/unset state, not equality
of the stored secret. Recovery resends once only when the reported set state
conflicts with the intent (set vs unset); when it matches, the client adopts
that state and drops the typed value. A clear is never adopted while its
queued `value: null` is still waiting to send. A terminal sync timeout aborts a
waiting Save rather than persisting an unresolved password intent.
A store that omits a recovering key from the sync reply is covered by the sync
timeout. A too-small timeout is reconciled by the ladder: a change that landed
is silently adopted when the sync or broadcast arrives, a transformed one can
show the conflict prompt, and the server-change dialog (Apply server / Keep
mine) appears only if the widget was left at the old AV. The recovery design
is in
[`docs/superpowers/specs/2026-11-11-client-ack-correlation-design.md`](docs/superpowers/specs/2026-11-11-client-ack-correlation-design.md),
with the current dialog behavior in
[`docs/superpowers/specs/2026-12-17-message-row-and-change-dialog-design.md`](docs/superpowers/specs/2026-12-17-message-row-and-change-dialog-design.md).

---

## HTTP Endpoints

When WebSocket is unavailable (slow connection, initial page-load race), or for
one-off actions, the browser uses HTTP:

| Method | Path | Purpose | Body |
|---|---|---|---|
| `POST` | `/api/settings/save` | Persist settings to storage | Partial settings JSON |
| `POST` | `/api/settings/reset` | Reload saved values | — |
| `POST` | `/api/system/reboot` | Restart device | — |
| `POST` | `/api/button` | Invoke a button | `{"group","key"}` JSON |
| `POST` | `/api/upload/<group>/<key>` | Preflight a file upload (advisory) | `{"name","size","type"}` JSON |
| `PUT` | `/api/upload/<group>/<key>?name=…&type=…` | Stream a raw file body | binary, `Content-Type: application/octet-stream` |

Every mutating JSON POST route (`/api/settings/save`,
`/api/settings/reset`, `/api/system/reboot`, `/api/button`, and upload preflight
`POST /api/upload/<group>/<key>`) requires `Content-Type: application/json`
(media type match; parameters and case tolerated). Missing or other types
return `415 Expected application/json` before the body is parsed/applied and leave
state unchanged. `PUT /api/upload/...` still requires
`application/octet-stream`. No CORS headers or `OPTIONS` handling are added, so
cross-origin browser preflights fail.

All endpoints return `text/plain` bodies. During `prsl_stop()` teardown, new
requests receive `503 Stopping`. During an active upload, Save, Reset, Reboot,
and another upload return `409 Upload in progress`.

These endpoints and the WebSocket are unauthenticated, and plain HTTP/WS is
not encrypted. Write-only passwords keep secrets out of responses but still
send a secret once on set/clear over the wire; use TLS or an application gate
(see [`examples/secure`](examples/secure/README.md)). The content-type and
`Origin` checks are mitigations, not authentication: there is no auth or CORS
read access, DNS rebinding remains possible if an attacker controls both
`Origin` and `Host`, and a TLS/reverse proxy must preserve the external `Host`
including a non-default port.

Raw clients must send the JSON header and a matching/missing `Origin`. Without
`-H 'Content-Type: application/json'` the curl call returns `415`; a mismatched
WebSocket `Origin` returns `403`, while missing `Origin` is allowed for
non-browser clients:

```bash
curl -i -X POST http://DEVICE/api/settings/reset \
  -H 'Content-Type: application/json' -d '{}'
websocat -H='Origin: http://DEVICE' ws://DEVICE/api/events
```

`POST /api/button` accepts a small JSON object with non-empty `group` and
`key`. Responses are:

- `200 OK` — the handler returned `ESP_OK` and the action started;
- `400 Invalid request` / `Request too large` — malformed or oversized body;
- `404 Unknown button` — no such button;
- `409 Button unavailable` — button is disabled or already executing;
- `500 Button failed` — handler returned an error.

The `PUT` upload stream endpoint requires `Content-Length` (a chunked body
returns `411`); device-side checks cover field existence (`404`), name/format
(`400`), size/accept limits (`413`/`415`), and one upload at a time (`409`). The
file-callback C API and upload lifecycle are in
[`API_REFERENCE.md`](API_REFERENCE.md#file-upload), and field/opts shapes are
in [`docs/reference/field-format.md`](docs/reference/field-format.md).
