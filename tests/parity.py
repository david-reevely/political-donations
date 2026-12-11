#!/usr/bin/env python3
"""
parity.py — Print, as JSON, how build_site.py normalizes and hashes a set of
awkward names. test_site.js checks that search.js gets exactly the same
results; if the two ever disagree, the browser looks in the wrong shard and
searches silently come back empty.
"""
import json
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import build_site  # noqa: E402

SAMPLES = ["Béchard", "O'Brien", "D’Amours", "OKAFOR, DANIEL", "Saint-Laurent",
           "Zylberstein", "Nguyễn", "Côté-Lévesque", "St. John", "MacDonald"]

out = []
for s in SAMPLES:
    norm = build_site.normalize(s)
    out.append({"input": s, "normalized": norm,
                "hashes": [build_site.fnv1a32(t) for t in norm.split()]})
print(json.dumps(out, ensure_ascii=False))
