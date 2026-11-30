"""Demo profile: the shared schema consumed by the test server preview.

The JSON is wire-shaped (the test server's own SETTINGS/STATUS format) so the
static showcase can reuse it. The firmware remains the source of truth; the
drift guard compares the example against this file.
"""
import json
from pathlib import Path

_raw = json.loads((Path(__file__).with_name("demo_schema.json")).read_text())
SETTINGS = _raw["settings"]
STATUS = _raw["status"]
