#!/usr/bin/env bash
set -euo pipefail
"$(npm root)"/.bin/terser app.js -o app.min.js -c passes=2 -m -d __DEV__=false
python3 scripts/generate_assets.py
