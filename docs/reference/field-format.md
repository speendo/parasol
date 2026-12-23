# Field Array Format

Every form field on the wire is a 3-element JSON array:

```
[type, label, opts]
```

Settings group objects carry fields and buttons in registration order. A
button uses the same 3-element shape with type `"button"` and has no value.
Status groups carry fields only. The message envelopes and runtime patches are
in [`WS_PROTOCOL.md`](../../WS_PROTOCOL.md); the C API that creates these
entries is in [`API_REFERENCE.md`](../../API_REFERENCE.md).

> Stability policy: see [Stability](../../README.md#stability) in the README.

## Table of Contents

- [Field Array Elements](#field-array-elements)
- [Supported Types](#supported-types)
- [Button Entries](#button-entries)
- [opts Dictionary](#opts-dictionary)
  - [value Coercion](#value-coercion)
- [Settings Payload](#settings-payload)
  - [File field example](#file-field-example)
- [Status Payload](#status-payload)
- [Partial and Runtime Updates](#partial-and-runtime-updates)

---

## Field Array Elements

| Position | Name | Type | Description |
|---|---|---|---|
| `[0]` | type | string | Form element type (see below) |
| `[1]` | label | string | Display label |
| `[2]` | opts | object | Control options (see below) |

---

## Supported Types

| Type | HTML Element | Editable | Used In |
|---|---|---|---|
| `text` | `<input type="text">` | yes | settings, status |
| `number` | `<input type="number">` | yes | settings, status |
| `password` | `<input type="password">` | yes | settings only |
| `email` | `<input type="email">` | yes | settings only |
| `tel` | `<input type="tel">` | yes | settings only |
| `url` | `<input type="url">` | yes | settings only |
| `color` | `<input type="color">` | yes | settings only |
| `textarea` | `<textarea>` | yes | settings, status (disabled in status) |
| `select` | `<select>` | yes | settings, status |
| `switch` | `<input type="checkbox" role="switch">` | yes | settings, status |
| `checkbox` | `<input type="checkbox">` | yes | settings, status |
| `radio` | `<input type="radio">` group | yes | settings, status |
| `range` | `<input type="range">` | yes | settings, status |
| `file` | file input + Upload button | no (read-only label) | settings only |
| `button` | `<button type="button">` | n/a (one-shot action) | settings only |

**Status fields** are always rendered disabled. Their values update through
WebSocket status pushes; user interaction is blocked. Status groups do not
contain buttons.

**File fields** are settings-only. The browser renders them read-only and never
sends their value in an apply or save body; the value is a developer-defined
file label updated only server-side.

---

## Button Entries

A button is `["button", label, opts]` in a settings group, in the same ordered
sequence as fields. Its opts use the button keys below. A button has no
`value`, never participates in dirty/Save/Reset/apply/sync, and is not sent in
status. Runtime changes arrive as a `type:"button"` patch carrying a complete
replacement entry; see [`WS_PROTOCOL.md`](../../WS_PROTOCOL.md).

```json
{
  "scan": ["button", "Scan", {
    "enabled": true,
    "variant": "secondary",
    "help": "Find nearby 2.4 GHz networks"
  }]
}
```

| Key | Type | Description |
|---|---|---|
| `enabled` | boolean | Whether the device will currently accept an invocation. Always emitted. |
| `variant` | string | `"secondary"` or `"contrast"`; omitted for the default `"primary"`. |
| `outline` | boolean | Include the outline modifier; omitted unless true. |
| `help` | string | Helper text; omitted when empty. |

---

## opts Dictionary

| Key | Type | Applies To | Description |
|---|---|---|---|
| `value` | any | all fields | Current value (type-coerced by the client). For `file`: the read-only label. |
| `options` | `[["value","Label"],...]` | select, radio, text | Allowed options or text suggestions as `[value, label]` pairs. Text suggestions apply only to editable settings fields. |
| `accept` | string | file | HTML file-input filter (extensions and/or MIME types). A UI/policy hint, not security. Omitted when unset. |
| `max_size` | number | file | Device-enforced byte limit. `0` = no limit. Omitted when unset. |
| `attrs` | object | fields | HTML attributes e.g. `{min, max, step, maxlength, placeholder}`. |
| `help` | string | all | Helper text shown below the control. |

`idle_timeout_ms` is a device-only file option: it is never sent on the wire
and has no opts key here. `accept` and `max_size` are emitted only when set;
they are typed and must not be smuggled through `attrs`.

### value Coercion

| Type | JS Value |
|---|---|
| `switch` | boolean (`el.checked`) |
| `checkbox` | boolean or null (`el.indeterminate ? null : el.checked`) |
| `radio` | string (selected option's value) |
| `number`, `range` | number (`parseFloat`) |
| all others | string (`el.value`) |

---

## Settings Payload

Settings messages carry a top-level `_meta` object with `dirty`, `show_reset`,
`show_reboot`, and `uploading`. This is the only meta container; there are no
top-level meta keys. Full envelope rules and patches are in
[`WS_PROTOCOL.md`](../../WS_PROTOCOL.md).

```json
{
  "_meta": {"dirty": false, "show_reset": true, "show_reboot": true, "uploading": false},
  "wifi": {
    "label": "Wi-Fi",
    "ssid": ["text", "SSID", {
      "value": "MyNetwork",
      "options": [["MyNetwork", "MyNetwork"], ["CafeGuest", "CafeGuest (-67 dBm)"]],
      "help": "Wi-Fi network name"
    }],
    "scan": ["button", "Scan", {"enabled": true, "help": "Find nearby 2.4 GHz networks"}],
    "password": ["password", "Password", {"value": "", "attrs": {"maxlength": 64}}],
    "mode": ["select", "Mode", {
      "value": "station",
      "options": [["station","Station"],["ap","Access Point"]]
    }]
  },
  "gpio": {
    "pin": ["number", "Pin Number", {"attrs": {"min": 0, "max": 39}, "value": 2, "help": "GPIO pin number"}],
    "direction": ["select", "Direction", {"options": [["input","Input"],["output","Output"]], "value": "output"}],
    "pull": ["radio", "Pull Resistor", {"options": [["none","None"],["up","Pull Up"],["down","Pull Down"]], "value": "none"}],
    "enabled": ["switch", "GPIO Enabled", {"value": true, "help": "Enable this GPIO pin"}],
    "inverted": ["switch", "Inverted", {"value": false, "help": "Invert GPIO signal level"}],
    "initial": ["select", "Initial State", {"options": [["low","Low"],["high","High"]], "value": "low"}]
  }
}
```

`_meta.dirty` is true when applied settings differ from persisted settings.
Groups may contain only buttons; they still render in the settings layout.

### File field example

```json
{
  "audio": {
    "label": "Audio",
    "clip": ["file", "Clip", {
      "value": "beep.mp3",
      "accept": ".mp3,audio/*",
      "max_size": 1048576,
      "help": "MP3, up to 1 MiB"
    }]
  }
}
```

---

## Status Payload

Status messages have no `_meta` object and no buttons. All fields render as
disabled; the device value is authoritative.

```json
{
  "type": "status",
  "data": {
    "system": {
      "uptime": ["text", "Uptime", {"value": "1d 2h 30m 15s"}],
      "fw_version": ["select", "Firmware", {
        "options": [["2.0.0","2.0.0"],["2.1.0","2.1.0"],["2.2.0-beta","2.2.0-beta"]],
        "value": "2.1.0"
      }],
      "led": ["switch", "LED", {"value": true, "help": "System LED indicator"}]
    },
    "network": {
      "mode": ["radio", "Mode", {
        "options": [["auto","Auto"],["manual","Manual"],["safe","Safe"]],
        "value": "auto",
        "help": "Network operation mode"
      }],
      "signal": ["range", "Signal", {"attrs": {"min": 0, "max": 100, "step": 1}, "value": "75", "help": "Signal strength %"}],
      "connection": ["select", "Connection", {
        "options": [["connected","Connected"],["disconnected","Disconnected"],["error","Error"]],
        "value": "connected"
      }]
    }
  }
}
```

---

## Partial and Runtime Updates

Settings and status support partial value payloads: only changed fields are
sent and the client updates matching controls by key.

```json
{"wifi": {"ssid": ["text", "SSID", {"value": "NewNetwork"}]}}
```

Two runtime message types bypass value handling:

- `type:"options"` replaces a field's complete option list and updates the
  existing widget in place without changing its value or draft.
- `type:"button"` replaces a button's label/opts entry in place without
  touching dirty/Save/Reset.

Both are documented in [`WS_PROTOCOL.md`](../../WS_PROTOCOL.md).
