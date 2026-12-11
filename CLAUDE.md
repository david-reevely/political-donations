# Political donations search

A static search tool over Elections Canada's "Contribution to all political
entities, as filed" open data. Built for David Reevely (The Logic, Ottawa
bureau) and colleagues: type a contributor's surname, pick which
name-and-place entries are one person, see what that person gave.

- Live site: https://david-reevely.github.io/political-donations/
- Design canvas (mockups, including the current revision as the R1/R2/R3
  artboards): https://claude.ai/artifact/EbFt4PU5MQbPQEwakNt226
- Source data: https://www.elections.ca/fin/oda/od_cntrbtn_de_e.zip
  (about 190 MB zipped, 3.7 GB / 10.1M rows unzipped, refreshed weekly)

## How it works

There is no server. GitHub Pages serves static files; the browser does the
searching.

1. `.github/workflows/build.yml` runs every Monday at 09:00 UTC, on every push
   to `main`, and by hand from the Actions tab. It downloads the zip (the CSV
   is inside a `PoliticalFinance/` folder, found with `find`), runs
   `build_site.py`, and deploys `site/` to Pages. A full run takes about 10
   minutes. The last step re-enables the workflow through the API, because
   GitHub paused the schedule after 60 days without commits (Aug 31 to
   Nov 15, 2026).
2. `build_site.py` streams the CSV and writes 1,024 gzipped JSON shards
   (`site/shards/s<N>.json.gz`, an estimated 165 MB in all) plus `site/manifest.json`.
   Each row goes into the shard for every token of the contributor's
   normalized surname: `fnv1a32(token) % 1024`. Shards and the manifest are
   build output, never committed.
3. In the browser, `site/search.js` normalizes the query the same way, fetches
   only the shards its words hash to, decompresses them with
   `DecompressionStream`, and keeps rows whose name, city, province and postal
   code contain every query word. `site/render.js` turns results into HTML
   strings (no DOM, so Node can test it). `site/index.html` holds the styles,
   the page state, URL handling and event wiring.

### Rules that must not drift

- **Normalization and hashing exist twice**, in `build_site.py` (`normalize`,
  `fnv1a32`) and `search.js`. They must give identical results, or searches
  silently return nothing. `tests/parity.py` and the first test check this;
  run the tests after touching either.
- **Shard row layout** (positions in each row array, defined in
  `build_site.py` `flush()` and read by `search.js` `expandShard()`):
  0 id, 1 date, 2 recipient*, 3 party*, 4 district*, 5 entity*, 6 contributor
  type*, 7 contributor name, 8 city, 9 province, 10 postal, 11 monetary cents,
  12 non-monetary cents, 13 event*, 14 given through, 15 leadership contestant,
  16 financial report*, 17 report part*. Starred fields are indexes into the
  shard's dictionaries (`d.r`, `d.p`, `d.t`, `d.e`, `d.c`, `d.v`, `d.f`, `d.g`).
  Changing the layout means changing both files and rebuilding.
- **Reading the CSV**: open with `utf-8-sig`. The file is several exports
  joined together and stray byte-order marks appear mid-file, so `clean()`
  strips `\ufeff` from every field. Amounts are space-padded, and zero is
  written `.00`. Columns are read by position (validated against the header).

## Duplicate filings (decided with David, December 2026)

The "as filed" data reports the same gift more than once. Collapsing is **on
by default**; "Show every filed record" turns it off. `dedupe()` in
`search.js`:

1. Rows with the same recipient, date and amounts are one gift. Keep the most
   authoritative report: final or annual returns over quarterly returns over
   weekly interim leadership reports. This covers quarterly vs annual party
   returns and weekly vs final leadership returns.
2. A directed contribution (report part mentions "directed") appears on the
   party's return and on the leadership campaign's. Merge the party-side row
   into the leadership-side row with the same date and amount. **The gift is
   attributed to the leadership campaign.**

Every kept row carries `.merged`, the list of filings it stands for; the "N
filings" button shows them. Deduplication runs within each name-and-place
entry, so two different people never merge into each other. Once the reader
ticks several entries as one person, it runs across their union.

Known limit: if one person really made two separate gifts of the same amount
to the same recipient on the same day, they count as one. The filings list
and the raw toggle make that visible.

## Entries and suggested matches

- An **entry** is one contributor as recorded: name, city, province and
  postal code after case, accents, punctuation and postal-code spacing are
  ignored (`entryKeyOf`). Spelling variants inside an entry show as "Also
  filed as".
- A **suggestion** joins entries with the same postal code, surname and first
  given name (`annotateMatches`). Entries that share a postal code but not a
  first name (usually a household) are flagged "Shared with", never
  suggested. Suggestions are information only; the reader ticks the boxes.
- Suggested entries are listed next to each other (`groupSuggested`) so the
  picker can bracket them.
- If a search returns only one entry, the page skips the picker.

## Design

Revised after a frontend-design review (December 2026). Keep to it:

- **Colour**: white paper, true black (`#000`) ink. The Logic teal `#009991`
  is for marks (logo, bracket, focus ring); the darker `#00706A` is for
  anything clickable and any teal text (it passes contrast on white; `#009991`
  does not). Party colours mean party and nothing else: Liberal `#B03030`,
  Conservative `#1A3A63`, Bloc `#1F93C9`, Green `#2E7D32`, NDP `#C0560A`,
  other `#8A8F8E` (`FAMILIES` in `search.js`).
- **Type**: Newsreader for the page title, the person's name, the summary
  sentence and year headings; Public Sans for everything else, with tabular
  figures.
- **Layout**: no cards or boxed panels; sections are separated by space and
  2px black rules. No capitalised eyebrow labels, no middle-dot separated
  details (write short sentences instead), no stat tiles.
- **The one bold element** is the contribution strip on the person page:
  every gift as a bar on a time axis, height by amount, colour by party.
  Hover shows the gift; clicking jumps to its row in the timeline.
- **Header**: The Logic logo (`site/the-logic-logo.svg`, built from the
  thelogic.co SVG), 42px tall on desktop and 33px on phones, links to
  thelogic.co; "Donation search" links to the start page.
- **Wording**: David edits copy directly on the design canvas. Treat strings
  he has changed as his (the tests pin several, e.g. "Choose matching names",
  the picker intro, "Collated from N filed reports", "What appears to be the
  same $X donation appears in N returns"). Don't rewrite them unasked.
- Visual changes are mocked up on the design canvas first and built after
  David approves them.

## Testing

```bash
bash tests/run.sh            # 33 checks against tests/fixture.csv
bash tests/run.sh --serve    # same, then serves the test site on :8090 (try ?q=okafor)
```

Needs Python 3 and Node 18+. `tests/make_fixture.py` regenerates
`tests/fixture.csv`; each block in it is a deliberate case (the Okafor family
for entries and suggestions, triple-reported directed gift, quarterly/annual
duplicates, a single entry with a non-monetary part, same-day gifts to
different candidates, two different people with identical gifts). Add a case
there when changing a rule, and a check in `tests/test_site.js`.

The fixture is tiny and invented. Before trusting a rule change, also build
from the real file:

```bash
python3 build_site.py /path/to/od_cntrbtn_de_e.csv site 1024   # several minutes; needs a few GB free for the sort
cd site && python3 -m http.server 8090
```

## Diagnostic scripts

Both read the raw CSV directly and print to the terminal.

- `tools/inspect_contributor.py <csv> "<surname>" [first-name-or-city]` prints
  every source column that matters for provenance (entity, report, part,
  dates, amounts) for one contributor's rows. This is how the duplicate
  filings were diagnosed.
- `tools/audit_reports.py <csv>` counts rows by political entity, report type
  and report part. Use it to see whether Elections Canada has added a report
  type the deduplication rules don't know about.

## Deploying

Every push to `main` triggers a full rebuild and deploy (about 10 minutes),
even for a one-line page change. Check the run in the Actions tab. Pages
serves only what the workflow uploads, so a page change isn't live until that
run finishes.

## Open work

- **Phase 2, email alerts** (deferred): a subscribe button per person, and a
  weekly job that compares new contributions against subscribers and emails
  them. It would follow David's other GitHub Actions monitors (Gmail SMTP,
  secrets set per repo). The subscriber list must not live in this repo,
  which is public.
- The live site is public and so is the whole index; that's fine for this
  already-public data but worth remembering.
- Search needs whole words. A partial surname can't be hashed to its shard, so
  there is no prefix or wildcard search. Results stop at 8,000 rows
  (`RESULT_LIMIT`) with a notice.
