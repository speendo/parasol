#!/usr/bin/env python3
"""Compare the demo firmware's C registrations with the frozen JSON schema.

The registration calls in examples/demo/src/main.cpp must stay one per line so
this parser can stay simple. It checks group IDs/labels and the combined ordered
field/button sequence (keys/labels/types); range bounds, options, defaults,
attrs, button appearance, and help text remain a manual parity checklist (see
the spec).
"""
import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_SOURCE = ROOT / "examples" / "demo" / "src" / "main.cpp"
DEFAULT_SCHEMA = ROOT / "test_server" / "demo_schema.json"

TYPE_MAP = {
    "PRSL_TEXT": "text",
    "PRSL_NUMBER": "number",
    "PRSL_PASSWORD": "password",
    "PRSL_EMAIL": "email",
    "PRSL_TEL": "tel",
    "PRSL_URL": "url",
    "PRSL_COLOR": "color",
    "PRSL_SWITCH": "switch",
    "PRSL_CHECKBOX": "checkbox",
    "PRSL_RANGE": "range",
    "PRSL_TEXTAREA": "textarea",
    "PRSL_RADIO": "radio",
    "PRSL_SELECT": "select",
    "PRSL_FILE": "file",
}

_CALL_RE = re.compile(
    r"^(prsl_add_group|prsl_add_field|prsl_add_field_opts|prsl_add_file_field"
    r"|prsl_add_button)\s*\((.*)\)\s*;$"
)
_PREFIX_RE = re.compile(r"^prsl_add_\w+\s*\(")


def _strip_comment(line):
    out = []
    in_str = False
    esc = False
    i = 0
    while i < len(line):
        ch = line[i]
        if in_str:
            out.append(ch)
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                in_str = False
            i += 1
            continue
        if ch == '"':
            in_str = True
            out.append(ch)
            i += 1
            continue
        if ch == "/" and i + 1 < len(line) and line[i + 1] == "/":
            break
        out.append(ch)
        i += 1
    return "".join(out)


def _split_args(text):
    args = []
    buf = []
    in_str = False
    esc = False
    depth = 0
    for ch in text:
        if in_str:
            buf.append(ch)
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                in_str = False
            continue
        if ch == '"':
            in_str = True
            buf.append(ch)
        elif ch in "([{":
            depth += 1
            buf.append(ch)
        elif ch in ")]}":
            depth -= 1
            buf.append(ch)
        elif ch == "," and depth == 0:
            args.append("".join(buf).strip())
            buf = []
        else:
            buf.append(ch)
    if in_str or depth != 0:
        raise ValueError("unbalanced call arguments")
    tail = "".join(buf).strip()
    if tail or args:
        args.append(tail)
    return args


def _c_string(arg):
    arg = arg.strip()
    if len(arg) < 2 or arg[0] != '"' or arg[-1] != '"':
        raise ValueError("expected a string literal, got %r" % arg)
    inner = arg[1:-1]
    out = []
    esc = False
    for ch in inner:
        if esc:
            out.append({"n": "\n", "r": "\r", "t": "\t",
                        '"': '"', "\\": "\\"}.get(ch, ch))
            esc = False
        elif ch == "\\":
            esc = True
        elif ch == '"':
            raise ValueError("unescaped quote in string literal")
        else:
            out.append(ch)
    if esc:
        raise ValueError("trailing escape in string literal")
    return "".join(out)


def _wire_type(token):
    token = token.strip()
    if token not in TYPE_MAP:
        raise ValueError("unknown field type %r" % token)
    return TYPE_MAP[token]


def parse_registrations(source):
    groups = {}
    controls = []
    seen = set()
    for lineno, raw in enumerate(source.splitlines(), 1):
        line = _strip_comment(raw).strip()
        if not line:
            continue
        m = _CALL_RE.match(line)
        if not m:
            if _PREFIX_RE.match(line):
                raise ValueError("line %d: malformed registration call" % lineno)
            continue
        call, body = m.group(1), m.group(2)
        try:
            args = _split_args(body)
        except ValueError as exc:
            raise ValueError("line %d: %s" % (lineno, exc)) from exc
        if call == "prsl_add_group":
            if len(args) != 2:
                raise ValueError("line %d: prsl_add_group expects 2 args" % lineno)
            gid, label = _c_string(args[0]), _c_string(args[1])
            if gid in groups:
                raise ValueError("line %d: duplicate group %r" % (lineno, gid))
            groups[gid] = label
        elif call == "prsl_add_button":
            if len(args) != 4:
                raise ValueError("line %d: prsl_add_button expects 4 args" % lineno)
            gid, key, label = (_c_string(args[0]), _c_string(args[1]),
                               _c_string(args[2]))
            _add_control(controls, seen, lineno, gid, key, "button", label)
        elif call == "prsl_add_file_field":
            if len(args) != 4:
                raise ValueError("line %d: prsl_add_file_field expects 4 args" % lineno)
            gid, key, label = (_c_string(args[0]), _c_string(args[1]),
                               _c_string(args[2]))
            _add_control(controls, seen, lineno, gid, key, "file", label)
        else:
            need = 5 if call == "prsl_add_field" else 7
            if len(args) != need:
                raise ValueError("line %d: %s expects %d args" %
                                 (lineno, call, need))
            ftype = _wire_type(args[0])
            gid, key, label = (_c_string(args[1]), _c_string(args[2]),
                               _c_string(args[3]))
            _add_control(controls, seen, lineno, gid, key, ftype, label)
    return {"groups": groups, "controls": controls}


def _add_control(controls, seen, lineno, gid, key, kind, label):
    if (gid, key) in seen:
        raise ValueError("line %d: duplicate control %s.%s" % (lineno, gid, key))
    seen.add((gid, key))
    controls.append((gid, key, kind, label))


def load_schema(path):
    raw = json.loads(Path(path).read_text())
    schema = {}
    for section in ("settings", "status"):
        for gid, group in raw.get(section, {}).items():
            if gid in schema:
                raise ValueError("duplicate schema group %r" % gid)
            controls = []
            for key, field in group.items():
                if key == "label":
                    continue
                controls.append((key, field[0], field[1]))
            schema[gid] = {"label": group.get("label", ""), "controls": controls}
    return schema


def compare(schema, regs):
    errors = []
    fw_groups = regs["groups"]
    fw_controls = regs["controls"]

    for gid in sorted(fw_groups):
        if gid not in schema:
            errors.append('unexpected group "%s"' % gid)
    for gid in sorted(schema):
        if gid not in fw_groups:
            errors.append('missing group "%s"' % gid)
            continue
        if fw_groups[gid] != schema[gid]["label"]:
            errors.append('group label mismatch "%s": firmware %r != schema %r'
                          % (gid, fw_groups[gid], schema[gid]["label"]))
        expected = schema[gid]["controls"]
        actual = [(k, kind, label) for g, k, kind, label in fw_controls
                  if g == gid]
        exp_pos = {key: i + 1 for i, (key, _kind, _label) in enumerate(expected)}
        act_pos = {key: i + 1 for i, (key, _kind, _label) in enumerate(actual)}
        exp_map = {key: (kind, label) for key, kind, label in expected}
        act_map = {key: (kind, label) for key, kind, label in actual}

        for key in exp_map:
            if key not in act_map:
                errors.append('missing control "%s.%s" at expected position %d'
                              % (gid, key, exp_pos[key]))
        for key in act_map:
            if key not in exp_map:
                errors.append('unexpected control "%s.%s" at firmware position %d'
                              % (gid, key, act_pos[key]))
                continue
            etype, elabel = exp_map[key]
            atype, alabel = act_map[key]
            if atype != etype:
                errors.append('type mismatch "%s.%s": firmware %r != schema %r'
                              % (gid, key, atype, etype))
            if alabel != elabel:
                errors.append('label mismatch "%s.%s": firmware %r != schema %r'
                              % (gid, key, alabel, elabel))

        common_expected = [k for k, _t, _l in expected if k in act_map]
        common_actual = [k for k, _t, _l in actual if k in exp_map]
        if common_expected != common_actual:
            for key in common_expected:
                if exp_pos[key] != act_pos[key]:
                    errors.append('order mismatch "%s.%s": expected position %d, '
                                  'firmware position %d'
                                  % (gid, key, exp_pos[key], act_pos[key]))
                    break
    return errors


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--source", default=str(DEFAULT_SOURCE))
    p.add_argument("--schema", default=str(DEFAULT_SCHEMA))
    args = p.parse_args(argv)
    try:
        regs = parse_registrations(Path(args.source).read_text())
        schema = load_schema(args.schema)
    except (OSError, ValueError, json.JSONDecodeError) as exc:
        print("ERROR: %s" % exc, file=sys.stderr)
        return 1
    errors = compare(schema, regs)
    if errors:
        for err in errors:
            print("DRIFT: %s" % err, file=sys.stderr)
        return 1
    print("OK: demo schema matches %d groups, %d controls" %
          (len(regs["groups"]), len(regs["controls"])))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
