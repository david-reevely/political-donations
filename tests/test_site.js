// test_site.js — checks search.js and render.js against shards built from
// tests/fixture.csv. Run through tests/run.sh, which builds the shards first.
//
//   node tests/test_site.js <built-site-dir>
//
// Needs Node 18 or later (for DecompressionStream, the same gunzip the
// browser uses). Exits non-zero if any check fails.
"use strict";
const fs = require("fs");
const path = require("path");

const SITE = path.resolve(process.argv[2] || "site");
const S = require(path.join(SITE, "search.js"));
const R = require(path.join(SITE, "render.js"));
const NB = JSON.parse(fs.readFileSync(path.join(SITE, "manifest.json"))).nbuckets;

async function gunzip(buf) {
  const stream = new Response(new Uint8Array(buf)).body.pipeThrough(new DecompressionStream("gzip"));
  return await new Response(stream).text();
}
const cache = {};
async function loadBucket(b) {
  if (!cache[b]) {
    const raw = fs.readFileSync(path.join(SITE, "shards", `s${b}.json.gz`));
    cache[b] = S.expandShard(JSON.parse(await gunzip(raw)));
  }
  return cache[b];
}

const results = [];
const check = (name, ok) => results.push([name, !!ok]);
const total = (rows) => rows.reduce((a, r) => a + r.mon + r.nonmon, 0).toFixed(2);
function person(q, E, sel, rows, raw, opts) {
  return R.renderPerson(Object.assign({
    query: q, entries: E, sel, rows, rawCount: raw.length, view: "timeline", collapse: true,
    party: "all", sort: "total", openFilings: {}, openGroups: {}
  }, opts || {}));
}

(async () => {
  // ---- Python/JS parity: normalization and shard hashing must agree ------
  const parityFile = path.join(SITE, "parity.json");
  if (fs.existsSync(parityFile)) {
    const parity = JSON.parse(fs.readFileSync(parityFile, "utf8"));
    const bad = parity.filter((p) => {
      const norm = S.normalize(p.input);
      const hashes = norm.split(" ").filter(Boolean).map(S.fnv1a32);
      return norm !== p.normalized || JSON.stringify(hashes) !== JSON.stringify(p.hashes);
    });
    check("Python and JS normalize and hash names identically" +
      (bad.length ? " (differ on: " + bad.map((b) => b.input).join(", ") + ")" : ""), bad.length === 0);
  }

  // ---- Okafor: entries, suggestions, picker -------------------------------
  const { rows } = await S.runQuery("okafor", NB, loadBucket);
  const E = S.buildEntries(rows, true);
  check("okafor: 5 name-and-place entries (case and postal variants folded)", E.length === 5);
  const iA = E.findIndex((e) => e.name === "Okafor, Daniel" && e.city === "Ottawa");
  const iB = E.findIndex((e) => e.name === "Okafor, Daniel J");
  check("okafor: suggested pair sits together in the list", Math.abs(iA - iB) === 1);
  check("okafor: exactly one suggestion (Ngozi and Calgary Daniel left out)", E.suggestions.length === 1);
  const sel = { [E[iA].id]: 1, [E[iB].id]: 1 };
  const raw = rows.filter((r) => sel[S.entryIdOf(r)]);
  const counted = S.dedupe(raw);
  check("okafor: 14 filed records collapse to 8 contributions", raw.length === 14 && counted.length === 8);
  check("okafor: collapsed total is $1,479.10", total(counted) === "1479.10");

  const pk = R.renderPicker({ query: "okafor", entries: E, selected: sel, truncated: false, collapse: true,
    selection: { n: counted.length, total: 1479.10 } });
  check("picker: David's intro wording", pk.includes("with the same underlying name, city and postal code are already grouped.<br>Tick all entries you believe represent the same person."));
  check("picker: suggestion note sits directly above the bracketed pair", /<tr class='note'>[\s\S]*?Likely the same person:[\s\S]*?<\/tr><tr class='sg sel'>/.test(pk));
  check("picker: suggestion wording", pk.includes("are both in postal code K1S 2L4 in Ottawa.<br>A third Ottawa entry in that postal code, Ngozi Okafor, has a different first name and is not suggested."));
  check("picker: two bracketed rows", (pk.match(/<tr class='sg/g) || []).length === 2);
  check("picker: household flagged as sharing a postal code", pk.includes("Shared with Daniel Okafor"));
  check("picker: selection bar wording", pk.includes("2 entries selected:</strong> 8 contributions totalling $1,479.10 once duplicate filings are collapsed."));
  check("picker: no middle-dot separators", !pk.includes("·"));

  // ---- Okafor: person page ------------------------------------------------
  const selE = E.filter((e) => sel[e.id]);
  const pp = person("okafor", E, selE, counted, raw);
  check("person: summary sentence", pp.includes("Gave $1,479.10 in 8 contributions between 2019 and 2025.<br>Most of it, $1,204.10, went to the Liberals."));
  check("person: place and entries line", pp.includes("Ottawa, ON, K1S 2L4. Combines 2 entries you picked, “Okafor, Daniel” and “Okafor, Daniel J”."));
  check("person: collated line", pp.includes("Duplicate filings collapsed: collated from 14 filed reports. Latest contribution Apr 17, 2025."));
  check("person: one strip bar per contribution", (pp.match(/class='bar'/g) || []).length === 8);
  check("person: tallest bar is full height", pp.includes("height:100.00%"));
  check("person: party key", /Liberal <strong>\$1,204\.10<\/strong> <span class='muted'>81%/.test(pp));
  check("person: row descriptions read as sentences",
    pp.includes("Liberal riding association, Ottawa Centre. Annual return.") &&
    pp.includes("Liberal leadership contestant. Directed through the party.") &&
    pp.includes("Registered party. Filed as “Okafor, Daniel J”.") &&
    pp.includes("Liberal candidate, Ottawa Centre. 44th general election."));
  check("person: rows carry ids for strip clicks", pp.includes("id='g-"));
  check("person: no middle-dot separators", !pp.includes("·"));
  const carney = counted.find((r) => r.recipient.startsWith("Carney"));
  check("dedupe: directed gift kept on the leadership side, 3 filings merged",
    carney && /leadership/i.test(carney.entity) && carney.merged.length === 3);
  const open = person("okafor", E, selE, counted, raw, { openFilings: { [carney.id]: 1 } });
  check("person: expanded filings wording", open.includes("What appears to be the same $100.00 donation appears in 3 returns:") && open.includes("Carney campaign (kept)"));
  const rawView = person("okafor", E, selE, raw, raw, { collapse: false, view: "recipient" });
  check("person: raw-records summary doesn't claim it was given", rawView.includes("Filed records show $2,254.10 across 14 records between 2019 and 2025."));
  check("person: by-recipient footer", rawView.includes("recipients</span>"));
  const csvLines = R.toCsv(counted, true).trim().split("\r\n");
  check("csv: header plus one line per contribution", csvLines.length === 9);

  // ---- Zylberstein: single entry, non-monetary ---------------------------
  const z = await S.runQuery("zylberstein", NB, loadBucket);
  const ze = S.buildEntries(z.rows, true);
  const zp = person("zylberstein", ze, ze, S.dedupe(z.rows), z.rows);
  check("single entry: summary sentence", zp.includes("Gave $450.00 in a single contribution in 2021.<br>It went to the Bloc Québécois."));
  check("single entry: non-monetary noted", zp.includes("Includes $150.00 in non-monetary contributions."));
  check("single entry: no back link or Change link", !zp.includes("data-act='back'"));

  // ---- Tester: same-day gifts to different recipients survive ------------
  const t = await S.runQuery("tester", NB, loadBucket);
  check("dedupe: two same-day $50 gifts to different candidates both kept", S.dedupe(t.rows).length === 2);

  // ---- Lindqvist: two people with identical gifts stay apart -------------
  const l = await S.runQuery("lindqvist", NB, loadBucket);
  const le = S.buildEntries(l.rows, true);
  check("two people: two entries, no suggestion", le.length === 2 && le.suggestions.length === 0);
  check("two people: neither entry's total absorbs the other's gift", le.every((e) => e.n === 1 && e.mon === 100));

  let failed = 0;
  for (const [name, ok] of results) {
    console.log((ok ? "PASS  " : "FAIL  ") + name);
    if (!ok) failed++;
  }
  console.log(`\n${results.length - failed} of ${results.length} checks passed.`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
