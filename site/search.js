/* search.js — pure search logic for the static contributor-donation site.
 * Loaded by index.html in the browser and by the Node test harness.
 * Normalization and the FNV-1a hash here must match build_site.py exactly,
 * or the browser will compute different shard buckets than the builder did.
 */
(function (root) {
  "use strict";

  var RESULT_LIMIT = 8000;

  var COMBINING = /[\u0300-\u036f]/g;
  var APOSTROPHE = /['\u2019\u2018\u0060\u00b4]/g;
  var NONWORD = /[^a-z0-9 ]+/g;
  var SPACES = /\s+/g;

  function normalize(s) {
    if (!s) return "";
    s = s.normalize("NFKD").replace(COMBINING, "");
    s = s.toLowerCase();
    s = s.replace(APOSTROPHE, "");
    s = s.replace(NONWORD, " ");
    return s.replace(SPACES, " ").trim();
  }

  // 32-bit FNV-1a over UTF-8 bytes. Normalized tokens are ASCII, so char codes
  // equal byte values; Math.imul keeps the multiply in 32-bit like Python's mask.
  function fnv1a32(s) {
    var h = 2166136261 >>> 0;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
  }

  function tokenize(query) {
    var t = normalize(query);
    return t ? t.split(" ") : [];
  }

  function queryBuckets(query, nbuckets) {
    var tokens = tokenize(query);
    var set = {};
    for (var i = 0; i < tokens.length; i++) {
      set[fnv1a32(tokens[i]) % nbuckets] = true;
    }
    return { tokens: tokens, buckets: Object.keys(set).map(Number) };
  }

  // Expand a raw shard payload into row objects with resolved dictionary values
  // and dollar amounts. Row array layout is defined in build_site.py.
  function expandShard(shard) {
    var d = shard.d, out = [];
    for (var i = 0; i < shard.rows.length; i++) {
      var r = shard.rows[i];
      out.push({
        id: r[0],
        date: r[1],
        recipient: d.r[r[2]] || "",
        party: d.p[r[3]] || "",
        district: d.t[r[4]] || "",
        entity: d.e[r[5]] || "",
        ctype: d.c[r[6]] || "",
        name: r[7],
        city: r[8],
        prov: r[9],
        postal: r[10],
        mon: r[11] / 100,
        nonmon: r[12] / 100,
        event: d.v[r[13]] || "",
        given: r[14],
        leader: r[15],
        report: (d.f && d.f[r[16]]) || "",
        part: (d.g && d.g[r[17]]) || ""
      });
    }
    return out;
  }

  function rowTokens(r) {
    var blob = normalize(r.name + " " + r.city + " " + r.prov + " " + r.postal);
    return blob ? blob.split(" ") : [];
  }

  function matchRow(r, tokens) {
    var set = {}, t = rowTokens(r);
    for (var i = 0; i < t.length; i++) set[t[i]] = true;
    for (var j = 0; j < tokens.length; j++) {
      if (!set[tokens[j]]) return false;
    }
    return true;
  }

  // loadBucket(bucketNumber) -> Promise<Array<rowObject>> (caller caches).
  async function runQuery(query, nbuckets, loadBucket) {
    var qb = queryBuckets(query, nbuckets);
    if (!qb.tokens.length) return { rows: [], truncated: false };
    var seen = {}, out = [], truncated = false;
    for (var i = 0; i < qb.buckets.length && !truncated; i++) {
      var rows = await loadBucket(qb.buckets[i]);
      for (var k = 0; k < rows.length; k++) {
        var r = rows[k];
        if (seen[r.id]) continue;
        if (matchRow(r, qb.tokens)) {
          seen[r.id] = true;
          out.push(r);
          if (out.length > RESULT_LIMIT) { truncated = true; break; }
        }
      }
    }
    return { rows: out.slice(0, RESULT_LIMIT), truncated: truncated };
  }

  // ---- party colours (mirror of app.py) ----------------------------------
  // ---- party families ----------------------------------------------------
  // The five main parties get a fixed colour and short label (historical name
  // variants fold in by substring); everything else is grey under its own name.
  var FAMILIES = [
    { key: "lib", match: "liberal", label: "Liberal", color: "#B03030" },
    { key: "con", match: "conservative", label: "Conservative", color: "#1A3A63" },
    { key: "bloc", match: "bloc", label: "Bloc Québécois", color: "#1F93C9" },
    { key: "grn", match: "green", label: "Green", color: "#2E7D32" },
    { key: "ndp", match: "new democratic", label: "NDP", color: "#C0560A" },
    { key: "ndp", match: "ndp", label: "NDP", color: "#C0560A" }
  ];
  var OTHER_COLOR = "#8A8A85";
  var FAMILY_ORDER = ["lib", "con", "bloc", "grn", "ndp"];

  function partyFamily(party) {
    var p = (party || "").toLowerCase();
    for (var i = 0; i < FAMILIES.length; i++) {
      var f = FAMILIES[i];
      if (p.indexOf(f.match) !== -1) return { key: f.key, label: f.label, color: f.color };
    }
    var label = (party || "").trim() || "No party";
    return { key: "o:" + normalize(label), label: label, color: OTHER_COLOR };
  }
  function partyColor(party) { return partyFamily(party).color; }

  // Sum amounts by party family; biggest first, main parties before others on ties.
  function partyMix(rows) {
    var m = {};
    rows.forEach(function (r) {
      var f = partyFamily(r.party);
      var b = m[f.key] || (m[f.key] = { key: f.key, label: f.label, color: f.color, amt: 0 });
      b.amt += (r.mon || 0) + (r.nonmon || 0);
    });
    var out = Object.keys(m).map(function (k) { return m[k]; });
    out.sort(function (a, b) {
      return (b.amt - a.amt) || (rank(a.key) - rank(b.key));
    });
    function rank(k) { var i = FAMILY_ORDER.indexOf(k); return i === -1 ? 99 : i; }
    return out;
  }

  // ---- contributor entries -----------------------------------------------
  // An entry is one contributor as recorded: the same name, city, province and
  // postal code once case, accents and punctuation are ignored. A person who
  // moved, or whose name was keyed differently, shows up as several entries;
  // the picker lets the reader decide which belong together.

  function fmtPostal(p) {
    var s = (p || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    return s.length === 6 ? s.slice(0, 3) + " " + s.slice(3) : s;
  }
  function entryKeyOf(r) {
    return [normalize(r.name), normalize(r.city), (r.prov || "").trim().toUpperCase(),
      fmtPostal(r.postal)].join("|");
  }
  function entryIdOf(r) { return fnv1a32(entryKeyOf(r)).toString(36); }

  function isAllCaps(s) { return /[A-Z]/.test(s) && s === s.toUpperCase(); }

  // Most frequent spelling, preferring one that isn't all capitals.
  function bestVariant(counts) {
    var keys = Object.keys(counts);
    keys.sort(function (a, b) {
      return (isAllCaps(a) - isAllCaps(b)) || (counts[b] - counts[a]) || a.localeCompare(b);
    });
    return keys;
  }

  function titleCase(s) {
    return s.toLowerCase().replace(/(^|[\s\-'’])([a-zà-ÿ])/g, function (m, p, c) {
      return p + c.toUpperCase();
    });
  }

  // "Okafor, Daniel J" -> "Daniel J Okafor". Names without a comma (businesses,
  // pre-2004 records) are left in their recorded order.
  function personName(raw) {
    var s = (raw || "").trim();
    if (isAllCaps(s)) s = titleCase(s);
    var i = s.indexOf(",");
    if (i === -1) return s;
    var last = s.slice(0, i).trim(), given = s.slice(i + 1).trim();
    return given ? given + " " + last : last;
  }

  function parseName(raw) {
    var n = normalize(raw), s = (raw || "");
    var i = s.indexOf(",");
    if (i === -1) {
      var t = n.split(" ");
      return { last: t[t.length - 1] || "", first: t.length > 1 ? t[0] : "" };
    }
    var given = normalize(s.slice(i + 1)).split(" ").filter(Boolean);
    return { last: normalize(s.slice(0, i)), first: given[0] || "" };
  }

  function yearOf(r) { var y = parseInt((r.date || "").slice(0, 4), 10); return isNaN(y) ? null : y; }

  // rows: raw (not deduplicated) rows. collapse: whether totals should count
  // duplicate filings once. Returns entries sorted by total, largest first.
  function buildEntries(rows, collapse) {
    var m = {};
    rows.forEach(function (r) {
      var k = entryKeyOf(r);
      (m[k] || (m[k] = [])).push(r);
    });
    var out = Object.keys(m).map(function (k) {
      var raw = m[k], names = {}, cities = {};
      raw.forEach(function (r) {
        names[r.name] = (names[r.name] || 0) + 1;
        if (r.city) cities[r.city] = (cities[r.city] || 0) + 1;
      });
      var nameOrder = bestVariant(names);
      var counted = collapse ? dedupe(raw) : raw;
      var mon = 0, nonmon = 0, minY = null, maxY = null, latest = "";
      counted.forEach(function (r) {
        mon += r.mon || 0; nonmon += r.nonmon || 0;
        var y = yearOf(r);
        if (y !== null) { minY = minY === null ? y : Math.min(minY, y); maxY = maxY === null ? y : Math.max(maxY, y); }
        if ((r.date || "") > latest) latest = r.date;
      });
      var first = raw[0];
      return {
        key: k, id: fnv1a32(k).toString(36), rows: raw,
        name: nameOrder[0], variants: nameOrder.slice(1),
        city: bestVariant(cities)[0] || "", prov: (first.prov || "").trim().toUpperCase(),
        postal: fmtPostal(first.postal), parsed: parseName(nameOrder[0]),
        n: counted.length, raw: raw.length, mon: mon, nonmon: nonmon,
        minYear: minY, maxYear: maxY, latest: latest, mix: partyMix(counted),
        suggestWith: [], samePostalAs: []
      };
    });
    out.sort(function (a, b) { return (b.mon + b.nonmon) - (a.mon + a.nonmon) || b.n - a.n; });
    annotateMatches(out);
    return groupSuggested(out);
  }

  // Keep the entries of each suggested match next to each other, at the
  // position of the highest-ranked one, so the picker can bracket them.
  function groupSuggested(entries) {
    var placed = {}, res = [];
    (entries.suggestions || []).forEach(function (sg) {
      sg.entries.sort(function (a, b) { return entries.indexOf(a) - entries.indexOf(b); });
    });
    entries.forEach(function (e) {
      if (placed[e.id]) return;
      var sg = (entries.suggestions || []).filter(function (s) { return s.entries.indexOf(e) !== -1; })[0];
      (sg ? sg.entries : [e]).forEach(function (x) {
        if (!placed[x.id]) { placed[x.id] = true; res.push(x); }
      });
    });
    res.suggestions = entries.suggestions || [];
    return res;
  }

  // Entries that share a postal code and the same surname and first given name
  // are probably one person keyed two ways; suggest them together. Entries that
  // share a postal code but not a first name (a household, often) are only
  // flagged, never suggested.
  function annotateMatches(entries) {
    var byPostal = {};
    entries.forEach(function (e) {
      if (e.postal) (byPostal[e.postal] || (byPostal[e.postal] = [])).push(e);
    });
    var suggestions = [];
    Object.keys(byPostal).forEach(function (pc) {
      var group = byPostal[pc];
      if (group.length < 2) return;
      var clusters = [];
      group.forEach(function (e) {
        var home = null;
        for (var i = 0; i < clusters.length; i++) {
          var c = clusters[i][0].parsed;
          if (c.last && c.last === e.parsed.last && c.first && c.first === e.parsed.first) { home = clusters[i]; break; }
        }
        if (home) home.push(e); else clusters.push([e]);
      });
      clusters.forEach(function (c) {
        if (c.length > 1) {
          var ids = c.map(function (e) { return e.id; });
          c.forEach(function (e) { e.suggestWith = ids.filter(function (x) { return x !== e.id; }); });
          var others = group.filter(function (e) { return c.indexOf(e) === -1; });
          suggestions.push({ postal: pc, city: c[0].city, entries: c, others: others });
        }
      });
      if (clusters.length > 1) {
        group.forEach(function (e) {
          clusters.forEach(function (c) {
            if (c.indexOf(e) === -1) e.samePostalAs.push(personName(c[0].name));
          });
        });
      }
    });
    entries.suggestions = suggestions;
    return suggestions;
  }

  function summarize(rows) {
    var m = {};
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i], key = r.name + "\u0000" + r.city + "\u0000" + r.prov;
      var b = m[key] || (m[key] = { name: r.name, city: r.city, province: r.prov, n: 0, mon: 0, nonmon: 0 });
      b.n++; b.mon += r.mon; b.nonmon += r.nonmon;
    }
    var out = Object.keys(m).map(function (k) { return m[k]; });
    out.sort(function (a, b) { return (b.mon - a.mon) || (b.n - a.n); });
    return out;
  }

  function groupByRecipient(rows) {
    var m = {};
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      var key = [r.recipient, r.party, r.district, r.entity].join("\u0000");
      (m[key] || (m[key] = [])).push(r);
    }
    var out = Object.keys(m).map(function (k) {
      var items = m[k];
      items.sort(function (a, b) { return (b.date || "").localeCompare(a.date || ""); });
      var mon = 0, nonmon = 0;
      for (var i = 0; i < items.length; i++) { mon += items[i].mon; nonmon += items[i].nonmon; }
      return {
        recipient: items[0].recipient, party: items[0].party,
        district: items[0].district, entity: items[0].entity,
        rows: items, mon: mon, nonmon: nonmon, latest: items[0].date || ""
      };
    });
    out.sort(function (a, b) { return (b.latest || "").localeCompare(a.latest || ""); });
    return out;
  }

  function sortChrono(rows) {
    return rows.slice().sort(function (a, b) {
      return (b.date || "").localeCompare(a.date || "");
    });
  }

  // ---- deduplication -----------------------------------------------------
  // The "as filed" file stacks the same contribution from overlapping returns:
  // interim weekly vs final leadership returns, quarterly vs comprehensive party
  // returns, and directed contributions reported by both the party and the
  // leadership campaign. We collapse those to one row per real gift, attributing
  // directed contributions to the leadership campaign, and keep the raw filings
  // on each survivor (.merged) so the UI can expand them.

  function cents(x) { return Math.round((x || 0) * 100); }

  function reportPriority(r) {
    var t = (r.report || "").toLowerCase();
    if (t.indexOf("weekly") !== -1) return 1;     // interim, superseded
    if (t.indexOf("quarterly") !== -1) return 2;  // periodic
    return 3;                                      // final / comprehensive
  }
  function isDirected(r) { return (r.part || "").toLowerCase().indexOf("directed") !== -1; }
  function entitySide(r) {
    var e = (r.entity || "").toLowerCase();
    if (e.indexOf("parties") !== -1) return "party";
    if (e.indexOf("leadership") !== -1) return "leadership";
    return "other";
  }

  function dedupe(rows) {
    // Stage 1: collapse identical gifts (same recipient, date, amount) that
    // recur across different returns; keep the most authoritative as canonical.
    var groups = {};
    rows.forEach(function (r) {
      var k = [r.recipient, r.date, cents(r.mon), cents(r.nonmon)].join("\u0000");
      (groups[k] || (groups[k] = [])).push(r);
    });
    var stage1 = [];
    Object.keys(groups).forEach(function (k) {
      var g = groups[k], canon = g[0];
      for (var i = 1; i < g.length; i++) {
        if (reportPriority(g[i]) > reportPriority(canon)) canon = g[i];
      }
      var c = {};
      for (var key in canon) if (canon.hasOwnProperty(key)) c[key] = canon[key];
      c.merged = g.slice();
      stage1.push(c);
    });

    // Stage 2: a directed contribution shows up on both the party's books and
    // the leadership campaign's; merge the party-side row into the matching
    // leadership-side row (same date + amount), attributing it to the campaign.
    var leadIndex = {};
    stage1.forEach(function (r) {
      if (isDirected(r) && entitySide(r) === "leadership") {
        var k = [r.date, cents(r.mon), cents(r.nonmon)].join("\u0000");
        (leadIndex[k] || (leadIndex[k] = [])).push(r);
      }
    });
    var dropped = [];
    var keep = stage1.filter(function (r) {
      if (isDirected(r) && entitySide(r) === "party") {
        var k = [r.date, cents(r.mon), cents(r.nonmon)].join("\u0000");
        var ls = leadIndex[k];
        if (ls && ls.length) {
          ls[0].merged = ls[0].merged.concat(r.merged);
          dropped.push(r);
          return false;
        }
      }
      return true;
    });
    return keep;
  }

  var api = {
    RESULT_LIMIT: RESULT_LIMIT,
    normalize: normalize, fnv1a32: fnv1a32, tokenize: tokenize,
    queryBuckets: queryBuckets, expandShard: expandShard, matchRow: matchRow,
    runQuery: runQuery, partyColor: partyColor, summarize: summarize,
    groupByRecipient: groupByRecipient, sortChrono: sortChrono, dedupe: dedupe,
    partyFamily: partyFamily, partyMix: partyMix, fmtPostal: fmtPostal,
    entryKeyOf: entryKeyOf, entryIdOf: entryIdOf, buildEntries: buildEntries,
    personName: personName, yearOf: yearOf, FAMILY_ORDER: FAMILY_ORDER
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Search = api;
})(typeof self !== "undefined" ? self : this);
