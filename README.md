# Political donations search

A static, client-side search over Elections Canada's "Contribution to all
political entities, as filed" dataset. Enter a contributor's surname, tick the
name-and-place entries that are one person, and see what they gave: a summary
sentence, every contribution on a timeline coloured by party, and the full list
by date or by recipient. Duplicate filings of the same gift are collapsed by
default.

Live: https://david-reevely.github.io/political-donations/

## How it works

There is no server. `build_site.py` streams the Elections Canada CSV and writes
1,024 gzipped JSON shards bucketed by a hash of the contributor's surname, plus
a `manifest.json`. The page (`site/index.html` + `search.js` + `render.js`)
computes the same hash in the browser, fetches only the shards a query needs,
decompresses them, filters, and renders. Everything is served as static files
from GitHub Pages.

The GitHub Actions workflow downloads the latest file every Monday (and on each
push to `main`), rebuilds the shards and deploys the site. The shards are
published as the Pages artifact, so they never bloat this repo.

## Tests

```bash
bash tests/run.sh            # builds shards from tests/fixture.csv and runs the checks
bash tests/run.sh --serve    # same, then serves the test site at http://localhost:8090
```

Needs Python 3 and Node 18 or later.

## Build from the real data

```bash
python3 build_site.py /path/to/od_cntrbtn_de_e.csv site 1024
cd site && python3 -m http.server 8090   # open http://localhost:8090
```

## Diagnostic scripts

- `tools/inspect_contributor.py` shows every provenance column for one
  contributor's rows in the raw CSV.
- `tools/audit_reports.py` counts rows by entity, report type and report part.

See `CLAUDE.md` for the rules behind deduplication and match suggestions, the
shard format, and design conventions.

## Notes

- Contributor names are **not** unique identifiers. Check city and postal code
  before relying on a match.
- Data source: Elections Canada open data (already public).
