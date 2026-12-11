#!/usr/bin/env bash
# run.sh — build shards from tests/fixture.csv into a temporary copy of the
# site, then run the checks against it. Run from anywhere:
#
#   bash tests/run.sh            # checks only
#   bash tests/run.sh --serve    # checks, then serve the test site on :8090
#
# Needs python3 and Node 18+.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

cp "$repo"/site/*.html "$repo"/site/*.js "$repo"/site/*.svg "$tmp"/
python3 "$repo/build_site.py" "$here/fixture.csv" "$tmp" 16 2>/dev/null
python3 "$here/parity.py" > "$tmp/parity.json"
node "$here/test_site.js" "$tmp"

if [[ "${1:-}" == "--serve" ]]; then
  echo "Serving the test site at http://localhost:8090/  (try ?q=okafor; Ctrl-C to stop)"
  cd "$tmp" && python3 -m http.server 8090
fi
