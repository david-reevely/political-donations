/* render.js — pure HTML-string builders for the results area.
 * No DOM access, so the Node test harness can assert on the markup.
 *
 *   renderPicker(ctx)  step 1: choose which name-and-place entries are one person
 *   renderPerson(ctx)  step 2: summary panels plus the timeline or by-recipient list
 *   toCsv(rows, collapse)  the rows currently listed, as CSV text
 */
(function (root) {
  "use strict";
  var S = (typeof module !== "undefined" && module.exports)
    ? require("./search.js") : root.Search;

  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var LEGEND = [
    ["Liberal", "#B03030"], ["Conservative", "#1A3A63"], ["Bloc Québécois", "#1F93C9"],
    ["Green", "#2E7D32"], ["NDP", "#C0560A"], ["Other", "#8A8A85"]
  ];
  var ORDINALS = ["", "", "second", "third", "fourth", "fifth", "sixth"];

  // ---- small helpers -----------------------------------------------------
  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function money(x) {
    return "$" + (x || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function shortMoney(x) {
    if (x < 1000) return "$" + Math.round(x);
    if (x < 1e6) return "$" + (x / 1000).toFixed(x < 10000 ? 1 : 0) + "k";
    return "$" + (x / 1e6).toFixed(1) + "M";
  }
  function plural(n, one, many) { return n.toLocaleString() + " " + (n === 1 ? one : (many || one + "s")); }
  function amt(r) { return (r.mon || 0) + (r.nonmon || 0); }
  function sum(rows) { return rows.reduce(function (a, r) { return a + amt(r); }, 0); }
  function dateParts(d) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d || "");
    return m ? { y: +m[1], m: +m[2], d: +m[3] } : null;
  }
  function shortDate(d) { var p = dateParts(d); return p ? MONTHS[p.m - 1] + " " + p.d : "—"; }
  function longDate(d) { var p = dateParts(d); return p ? MONTHS[p.m - 1] + " " + p.d + ", " + p.y : "—"; }
  function span(minY, maxY) {
    if (minY == null) return "—";
    return minY === maxY ? String(minY) : minY + "–" + maxY;
  }
  function yearsOf(rows) {
    var lo = null, hi = null;
    rows.forEach(function (r) {
      var y = S.yearOf(r);
      if (y !== null) { lo = lo === null ? y : Math.min(lo, y); hi = hi === null ? y : Math.max(hi, y); }
    });
    return { lo: lo, hi: hi };
  }
  function cleanReport(s) {
    return (s || "").replace(/\s*\(\d{4}\)/g, "").replace(/\s+/g, " ").trim();
  }
  function place(e) { return [e.city, e.prov].filter(Boolean).join(", "); }
  function quoteList(items) {
    var q = items.map(function (s) { return "“" + esc(s) + "”"; });
    if (q.length <= 2) return q.join(" and ");
    return q.slice(0, -1).join(", ") + " and " + q[q.length - 1];
  }
  function dot(color) { return "<span class='dot' style='background:" + color + "'></span>"; }
  function mixBar(mix, total, cls, label) {
    if (!total) return "<div class='" + cls + "'></div>";
    var aria = label ? " role='img' aria-label='" + esc(mix.map(function (m) {
      return m.label + " " + Math.round(m.amt / total * 100) + " percent";
    }).join(", ")) + "'" : "";
    return "<div class='" + cls + "'" + aria + ">" + mix.map(function (m) {
      return "<span style='width:" + (m.amt / total * 100).toFixed(2) + "%;background:" + m.color + "'></span>";
    }).join("") + "</div>";
  }
  function svg(size, paths, cls) {
    return "<svg" + (cls ? " class='" + cls + "'" : "") + " aria-hidden='true' width='" + size + "' height='" + size +
      "' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'>" + paths + "</svg>";
  }
  var P_LINK = "<path d='M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1'></path><path d='M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1'></path>";
  var P_DOWN = "<path d='M12 4v11'></path><path d='M7 10l5 5 5-5'></path><path d='M5 20h14'></path>";
  var P_BACK = "<path d='M15 18l-6-6 6-6'></path>";
  var P_CHEV = "<path d='M6 9l6 6 6-6'></path>";

  // ---- describing a contribution -----------------------------------------
  var ENTITY_LABELS = [
    ["parties", "Registered party"], ["associations", "Riding association"],
    ["leadership", "Leadership contestant"], ["nomination", "Nomination contestant"],
    ["candidates", "Candidate"]
  ];
  function entityLabel(entity) {
    var e = (entity || "").toLowerCase();
    for (var i = 0; i < ENTITY_LABELS.length; i++) if (e.indexOf(ENTITY_LABELS[i][0]) !== -1) return ENTITY_LABELS[i][1];
    return entity || "";
  }
  function isParty(r) { return (r.entity || "").toLowerCase().indexOf("parties") !== -1; }
  function isLeadership(r) { return (r.entity || "").toLowerCase().indexOf("leadership") !== -1; }
  function isDirected(r) { return (r.part || "").toLowerCase().indexOf("directed") !== -1; }

  // Who the recipient is: entity type, party, riding, election.
  function recipientDesc(r) {
    var el = entityLabel(r.entity), parts = [el];
    if (!isParty(r) && r.party) parts.push(S.partyFamily(r.party).label);
    if (r.district) parts.push(r.district);
    var ev = (r.event || "").trim();
    if (ev && (el === "Candidate" || el === "Nomination contestant")) parts.push(ev);
    return parts.filter(Boolean).join(" · ");
  }

  // What is particular to this gift: directed money, how it was given, which
  // entry it was filed under, and (when showing every record) which return.
  function giftNotes(r, ctx) {
    var notes = [];
    if (isLeadership(r) && isDirected(r)) notes.push("Directed through the party");
    else if (isParty(r) && r.leader) notes.push("Directed to " + r.leader);
    if (r.given) notes.push("Via " + r.given);
    if (r.nonmon) notes.push(money(r.nonmon) + " non-monetary");
    if (ctx.primaryId && S.entryIdOf(r) !== ctx.primaryId) {
      var label = "Filed as “" + r.name + "”";
      if (ctx.multiPlace) label += ", " + [r.city, r.prov].filter(Boolean).join(", ");
      notes.push(label);
    }
    if (!ctx.collapse && r.report) notes.push(cleanReport(r.report));
    return notes;
  }
  function rowDesc(r, ctx) {
    var parts = [recipientDesc(r)];
    var ev = (r.event || "").trim();
    if (ev && entityLabel(r.entity) === "Riding association" && /^annual$/i.test(ev)) parts.push("Annual return");
    return parts.concat(giftNotes(r, ctx)).filter(Boolean).join(" · ");
  }

  function filingsControl(r, ctx) {
    if (!ctx.collapse || !r.merged) return "";
    if (r.merged.length <= 1) return "<span class='muted small'>1 filing</span>";
    var open = !!ctx.openFilings[r.id];
    return "<button type='button' class='filings' data-filings='" + r.id + "' aria-expanded='" + open + "'>" +
      r.merged.length + " filings</button>";
  }
  function filingsDetail(r, ctx) {
    if (!ctx.collapse || !r.merged || r.merged.length <= 1 || !ctx.openFilings[r.id]) return "";
    var items = r.merged.map(function (m) {
      var kept = m.id === r.id;
      var who = isLeadership(m) ? m.recipient + " campaign" : m.recipient;
      var name = esc(cleanReport(m.report) || "Return");
      return "<li>" + (kept ? "<strong>" + name + "</strong>" : name) + ", " + esc(who) + (kept ? " (kept)" : "") + "</li>";
    }).join("");
    return "<div class='filing-detail'><p>Counted once, here. What appears to be the same " +
      money(amt(r)) + " donation appears in " + r.merged.length + " returns:</p><ul>" + items + "</ul></div>";
  }

  // ---- step 1: the picker ------------------------------------------------
  function suggestionCard(sg) {
    var names = sg.entries.map(function (e) { return e.name; });
    var where = sg.city ? " in " + esc(sg.city) : "";
    var html = "<strong>Likely the same person:</strong> " + quoteList(names) + " are " +
      (sg.entries.length === 2 ? "both" : "all") + " in postal code " + esc(sg.postal) + where + ".";
    if (sg.others.length === 1) {
      var ord = ORDINALS[sg.entries.length + 1];
      html += "<br>" + (ord ? "A " + ord : "Another") + (sg.city ? " " + esc(sg.city) : "") +
        " entry in that postal code, " + esc(S.personName(sg.others[0].name)) +
        ", has a different first name and is not suggested.";
    } else if (sg.others.length > 1) {
      html += "<br>" + sg.others.length + " other entries in that postal code (" +
        sg.others.map(function (e) { return esc(S.personName(e.name)); }).join(", ") +
        ") have different first names and are not suggested.";
    }
    return "<section class='suggest' aria-label='Suggested match'>" + svg(22, P_LINK) + "<p>" + html + "</p></section>";
  }

  function pickerRow(e, selected) {
    var on = !!selected[e.id], total = e.mon + e.nonmon, variants = "";
    if (e.variants.length) {
      var shown = e.variants.slice(0, 2).map(function (v) { return "“" + esc(v) + "”"; }).join(", ");
      if (e.variants.length > 2) shown += " and " + (e.variants.length - 2) + " more";
      variants = "<div class='sub'>also filed as " + shown + "</div>";
    }
    var samePostal = (!e.suggestWith.length && e.samePostalAs.length)
      ? "<div class='sub'>Same postal code as " + esc(e.samePostalAs.join(", ")) + "</div>" : "";
    return "<tr" + (on ? " class='sel'" : "") + ">" +
      "<td class='ck'><input type='checkbox' class='pick' id='pick-" + e.id + "' data-id='" + e.id + "'" +
      (on ? " checked" : "") + " aria-label='" + esc(e.name + ", " + (e.city || e.prov || "no city")) + "'></td>" +
      "<td><label for='pick-" + e.id + "' class='strong'>" + esc(e.name) + "</label>" + variants + "</td>" +
      "<td>" + esc(place(e) || "—") + (e.postal ? " <span class='muted'>· " + esc(e.postal) + "</span>" : "") + samePostal + "</td>" +
      "<td class='mixcell'>" + mixBar(e.mix, total, "mix") + "</td>" +
      "<td class='num'>" + e.n.toLocaleString() + "</td>" +
      "<td class='num strong'>" + money(total) + "</td>" +
      "<td class='dim'>" + span(e.minYear, e.maxYear) + "</td></tr>";
  }

  // ctx: { query, entries, selected, truncated, collapse, selection: {n, total} }
  function renderPicker(ctx) {
    var E = ctx.entries, sel = ctx.selected;
    var nSel = E.filter(function (e) { return sel[e.id]; }).length;
    var counted = E.reduce(function (a, e) { return a + e.n; }, 0);
    var p = [];
    p.push("<div class='intro'><span class='eyebrow'>Step 1 of 2 · Choose the person</span>" +
      "<h1>Choose matching names</h1>" +
      "<p>Found " + plural(counted, "contribution") + " for “" + esc(ctx.query) + "” in " +
      plural(E.length, "name-and-place entry", "name-and-place entries") + ".<br>" +
      "Capitalization and accent variants with the same name, city and postal code are already grouped.<br>" +
      "Tick each entry you believe is one person.</p></div>");
    if (ctx.truncated) {
      p.push("<div class='warn'>Only the first " + S.RESULT_LIMIT.toLocaleString() +
        " matching records were loaded. Add a first name or city to narrow the search.</div>");
    }
    (E.suggestions || []).forEach(function (sg) { p.push(suggestionCard(sg)); });
    p.push("<div class='legend'><span>Bars show where each listed donor's money went:</span>" +
      LEGEND.map(function (l) { return "<span class='lg'><i style='background:" + l[1] + "'></i>" + esc(l[0]) + "</span>"; }).join("") +
      "</div>");
    p.push("<div class='tablebox'><table class='picker'><thead><tr>" +
      "<th class='ck'><span class='sr'>Select</span></th><th>Contributor, as filed</th><th>Place</th>" +
      "<th class='mixcell'>Party mix</th><th class='num'>Gifts</th><th class='num'>Total</th><th>Active</th>" +
      "</tr></thead><tbody>" + E.map(function (e) { return pickerRow(e, sel); }).join("") + "</tbody></table></div>");
    var s = ctx.selection;
    p.push("<div class='selbar'>" + (nSel
      ? "<p><strong>" + plural(nSel, "entry", "entries") + " selected</strong> · " + plural(s.n, "contribution") +
        " · " + money(s.total) + (ctx.collapse ? " after collapsing duplicate filings" : " counting every filed record") + "</p>" +
        "<button type='button' class='ghost-dark' data-act='clear'>Clear</button>" +
        "<button type='button' class='light' data-act='view'>View as one person</button>"
      : "<p>Tick the entries that belong to one person.</p>" +
        "<button type='button' class='light' data-act='view' disabled>View as one person</button>") + "</div>");
    p.push("<p class='foot-note'>Names are not unique identifiers in this data, so check postal codes before being certain of a match. " +
      "Or <a href='#' data-act='all'>see all " + plural(E.length, "entry", "entries") + " together</a>.</p>");
    return p.join("");
  }

  // ---- step 2: the person ------------------------------------------------
  function headline(sel, query) {
    var a = sel[0].parsed;
    var same = sel.every(function (e) { return e.parsed.last === a.last && e.parsed.first === a.first; });
    return same ? S.personName(sel[0].name) : "“" + query + "”: " + plural(sel.length, "entry", "entries");
  }

  function tiles(rows, ctx) {
    var nonmon = rows.reduce(function (a, r) { return a + (r.nonmon || 0); }, 0);
    var yrs = yearsOf(rows);
    var latest = rows.reduce(function (a, r) { return (r.date || "") > a ? r.date : a; }, "");
    var totalSub = nonmon ? "Includes " + money(nonmon) + " non-monetary"
      : (ctx.collapse ? "Duplicate filings collapsed" : "Every filed record counted");
    var countSub = ctx.collapse ? "Collated from " + plural(ctx.rawCount, "filed report") : "Duplicate filings not collapsed";
    function tile(label, value, sub) {
      return "<div class='tile'><span class='t-l'>" + label + "</span><span class='t-v'>" + value +
        "</span><span class='t-s'>" + sub + "</span></div>";
    }
    return "<section class='tiles' aria-label='Summary'>" +
      tile("Total given", money(sum(rows)), esc(totalSub)) +
      tile("Contributions", rows.length.toLocaleString(), esc(countSub)) +
      tile("Active", span(yrs.lo, yrs.hi), latest ? "Latest " + longDate(latest) : "") + "</section>";
  }

  function byParty(rows) {
    var mix = S.partyMix(rows), total = sum(rows);
    var list = mix.map(function (m) {
      return "<div class='prow'><span class='sq' style='background:" + m.color + "'></span>" +
        "<span class='grow'>" + esc(m.label) + "</span><span class='muted pct'>" +
        (total ? Math.round(m.amt / total * 100) : 0) + "%</span><span class='pamt'>" + money(m.amt) + "</span></div>";
    }).join("");
    return "<div class='panel'><h2>By party</h2>" + mixBar(mix, total, "mix big", true) + "<div class='plist'>" + list + "</div></div>";
  }

  function byYear(rows) {
    var yrs = yearsOf(rows);
    if (yrs.lo === null) return "";
    var order = S.partyMix(rows).map(function (m) { return m.key; });
    var cols = [], max = 0;
    for (var y = yrs.lo; y <= yrs.hi; y++) {
      var inYear = rows.filter(function (r) { return S.yearOf(r) === y; });
      var mix = S.partyMix(inYear);
      // Biggest party overall at the bottom of each stack.
      mix.sort(function (a, b) { return order.indexOf(b.key) - order.indexOf(a.key); });
      var t = sum(inYear);
      if (t > max) max = t;
      cols.push({ y: y, t: t, mix: mix });
    }
    var n = cols.length, labels = n <= 14, step = Math.ceil(n / 12);
    var bars = cols.map(function (c) {
      var segs = c.mix.map(function (m) {
        return "<span style='height:" + Math.max(1, Math.round(m.amt / max * 120)) + "px;background:" + m.color + "'></span>";
      }).join("");
      return "<div class='ycol'>" + (labels && c.t ? "<span class='yv'>" + shortMoney(c.t) + "</span>" : "") +
        (c.t ? "<div class='ybar'>" + segs + "</div>" : "") + "</div>";
    }).join("");
    var aria = cols.filter(function (c) { return c.t; }).map(function (c) { return c.y + " " + money(c.t); }).join(", ");
    var axis = cols.map(function (c, i) { return "<span>" + (i % step === 0 || i === n - 1 ? c.y : "") + "</span>"; }).join("");
    var grid = "grid-template-columns:repeat(" + n + ",minmax(0,1fr))";
    return "<div class='panel'><h2>By year</h2><div class='ychart' role='img' aria-label='" + esc(aria) + "' style='" + grid + "'>" +
      bars + "</div><div class='yaxis' style='" + grid + "'>" + axis + "</div></div>";
  }

  function toolbar(ctx, families, party) {
    var t = ["<div class='toolbar'>"];
    t.push("<div class='seg' role='group' aria-label='View'>" +
      "<button type='button' data-view='timeline' aria-pressed='" + (ctx.view !== "recipient") + "'>Timeline</button>" +
      "<button type='button' data-view='recipient' aria-pressed='" + (ctx.view === "recipient") + "'>By recipient</button></div>");
    if (families.length > 1) {
      t.push("<div class='chips' role='group' aria-label='Party filter'>" +
        "<button type='button' class='chip' data-party='all' aria-pressed='" + (party === "all") + "'>All parties</button>" +
        families.map(function (f) {
          return "<button type='button' class='chip' data-party='" + esc(f.key) + "' aria-pressed='" + (party === f.key) + "'>" +
            "<span class='dot sm' style='background:" + f.color + "'></span>" + esc(f.label) + "</button>";
        }).join("") + "</div>");
    }
    if (ctx.view === "recipient") {
      var opt = function (v, l) { return "<option value='" + v + "'" + (ctx.sort === v ? " selected" : "") + ">" + l + "</option>"; };
      t.push("<label class='sortlab'>Sort <select id='sort'>" + opt("total", "Largest total") + opt("recent", "Most recent") +
        opt("party", "Party") + "</select></label>");
    }
    t.push("<label class='rawtoggle'><input type='checkbox' id='rawToggle'" + (ctx.collapse ? "" : " checked") +
      "> Show every filed record (" + ctx.rawCount.toLocaleString() + ")</label></div>");
    return t.join("");
  }

  function timeline(rows, ctx) {
    var out = [], cur, bucket = [];
    function flush() {
      if (!bucket.length) return;
      out.push("<div class='yhead'><span>" + (cur === null ? "Undated" : cur) + "</span><span>" + money(sum(bucket)) + "</span></div>");
      bucket.forEach(function (r) {
        out.push("<div class='tl-row'><span class='tl-date'>" + shortDate(r.date) + "</span>" +
          "<div class='tl-main'>" + dot(S.partyFamily(r.party).color) + "<div><div class='tl-recip'>" +
          esc(r.recipient || "(unnamed recipient)") + "</div><div class='tl-desc'>" + esc(rowDesc(r, ctx)) + "</div></div></div>" +
          "<span class='tl-fil'>" + filingsControl(r, ctx) + "</span>" +
          "<span class='tl-amt'>" + money(amt(r)) + "</span></div>" + filingsDetail(r, ctx));
      });
      bucket = [];
    }
    S.sortChrono(rows).forEach(function (r, i) {
      var y = S.yearOf(r);
      if (i === 0 || y !== cur) { flush(); cur = y; }
      bucket.push(r);
    });
    flush();
    return "<div class='tl'>" + out.join("") + "</div>";
  }

  function recipientGroups(rows, ctx) {
    var famRank = function (k) { var i = S.FAMILY_ORDER.indexOf(k); return i === -1 ? 99 : i; };
    var groups = S.groupByRecipient(rows).map(function (g) {
      var y = yearsOf(g.rows);
      g.total = sum(g.rows); g.lo = y.lo; g.hi = y.hi;
      g.fam = S.partyFamily(g.party);
      g.key = S.fnv1a32([g.recipient, g.party, g.district, g.entity].join("|")).toString(36);
      return g;
    });
    if (ctx.sort === "recent") groups.sort(function (a, b) { return (b.latest || "").localeCompare(a.latest || "") || b.total - a.total; });
    else if (ctx.sort === "party") groups.sort(function (a, b) { return famRank(a.fam.key) - famRank(b.fam.key) || b.total - a.total; });
    else groups.sort(function (a, b) { return b.total - a.total || (b.latest || "").localeCompare(a.latest || ""); });

    var head = "<div class='rg-cols rg-head'><span></span><span>Recipient</span><span class='num'>Gifts</span>" +
      "<span>Span</span><span class='num'>Total</span><span></span></div>";
    var body = groups.map(function (g, i) {
      var open = ctx.openGroups[g.key] !== undefined ? ctx.openGroups[g.key] : i === 0;
      var inner = g.rows.map(function (r) {
        return "<div class='rg-row'><span class='dim'>" + longDate(r.date) + "</span>" +
          "<span class='muted small'>" + esc(giftNotes(r, ctx).join(" · ")) + "</span>" +
          "<span>" + filingsControl(r, ctx) + "</span><span class='num strong'>" + money(amt(r)) + "</span></div>" +
          filingsDetail(r, ctx);
      }).join("");
      return "<details class='rg' data-gkey='" + g.key + "'" + (open ? " open" : "") + "><summary class='rg-cols'>" +
        dot(g.fam.color) + "<span><span class='tl-recip'>" + esc(g.recipient || "(unnamed recipient)") + "</span>" +
        "<span class='tl-desc'>" + esc(recipientDesc(g.rows[0])) + "</span></span>" +
        "<span class='num'>" + g.rows.length + "</span><span class='dim'>" + span(g.lo, g.hi) + "</span>" +
        "<span class='num strong'>" + money(g.total) + "</span>" + svg(18, P_CHEV, "chev") + "</summary>" +
        "<div class='rg-body'>" + inner + "</div></details>";
    }).join("");
    var y = yearsOf(rows);
    var foot = "<div class='rg-cols rg-foot'><span></span><span>" + plural(groups.length, "recipient") + "</span>" +
      "<span class='num'>" + rows.length + "</span><span>" + span(y.lo, y.hi) + "</span>" +
      "<span class='num'>" + money(sum(rows)) + "</span><span></span></div>";
    return "<div class='rgroups'>" + head + body + foot + "</div>";
  }

  // ctx: { query, entries, sel (selected entries, largest first), rows (rows
  //   to count for the selection, deduplicated unless collapse is off),
  //   rawCount, view, collapse, party, sort, openFilings, openGroups, truncated }
  function renderPerson(ctx) {
    var sel = ctx.sel, rows = ctx.rows, cities = {};
    sel.forEach(function (e) { cities[place(e)] = true; });
    var places = Object.keys(cities).filter(Boolean);
    var lctx = {
      collapse: ctx.collapse, openFilings: ctx.openFilings || {}, openGroups: ctx.openGroups || {}, sort: ctx.sort,
      primaryId: sel.length > 1 ? sel[0].id : null, multiPlace: places.length > 1
    };
    var p = [];
    if (ctx.entries.length > 1) {
      p.push("<a href='#' class='back' data-act='back'>" + svg(16, P_BACK) + "Back to " +
        plural(ctx.entries.length, "entry", "entries") + " for “" + esc(ctx.query) + "”</a>");
    }
    if (ctx.truncated) {
      p.push("<div class='warn'>Only the first " + S.RESULT_LIMIT.toLocaleString() +
        " matching records were loaded, so these totals may be incomplete. Add a first name or city to the search.</div>");
    }
    var postals = [];
    sel.forEach(function (e) { if (e.postal && postals.indexOf(e.postal) === -1) postals.push(e.postal); });
    var chips = sel.length > 1
      ? "<div class='combo'><span class='muted'>Combines " + plural(sel.length, "entry", "entries") + " you picked:</span>" +
        sel.map(function (e) {
          return "<span class='pill'>" + esc(e.name) + (lctx.multiPlace ? " · " + esc(e.city || e.prov) : "") + "</span>";
        }).join("") + "<a href='#' data-act='back'>Change</a></div>"
      : "";
    p.push("<section class='phead'><div class='pid'><h1>" + esc(headline(sel, ctx.query)) + "</h1>" +
      "<p class='place'>" + esc(places.join("; ") || "No address recorded") + (postals.length ? " · " + esc(postals.join(", ")) : "") + "</p>" +
      chips + "</div><div class='actions'>" +
      "<button type='button' class='btn' data-act='copy'>" + svg(16, P_LINK) + "<span>Copy link</span></button>" +
      "<button type='button' class='btn' data-act='csv'>" + svg(16, P_DOWN) + "Export CSV</button></div></section>");

    p.push(tiles(rows, ctx));
    p.push("<section class='panels'>" + byParty(rows) + byYear(rows) + "</section>");

    var families = S.partyMix(rows);
    var party = families.some(function (f) { return f.key === ctx.party; }) ? ctx.party : "all";
    var listRows = party === "all" ? rows : rows.filter(function (r) { return S.partyFamily(r.party).key === party; });
    p.push("<section class='list' aria-label='Contributions'>" + toolbar(ctx, families, party) +
      (party !== "all" ? "<p class='filtered'>Showing " + listRows.length + " of " + plural(rows.length, "contribution") +
        " · " + money(sum(listRows)) + "</p>" : "") +
      (ctx.view === "recipient" ? recipientGroups(listRows, lctx) : timeline(listRows, lctx)) + "</section>");
    return p.join("");
  }

  // ---- CSV ---------------------------------------------------------------
  function csvCell(v) {
    var s = String(v == null ? "" : v);
    return /[",\r\n]/.test(s) ? "\"" + s.replace(/"/g, "\"\"") + "\"" : s;
  }
  function toCsv(rows, collapse) {
    var head = ["date", "monetary", "non_monetary", "recipient", "recipient_type", "party", "district", "event",
      "contributor_as_filed", "city", "province", "postal_code", "directed_to", "given_through",
      collapse ? "filings_merged" : "report", collapse ? "reports" : "report_part"];
    var lines = [head.join(",")];
    S.sortChrono(rows).forEach(function (r) {
      var merged = r.merged || [r];
      lines.push([r.date, (r.mon || 0).toFixed(2), (r.nonmon || 0).toFixed(2), r.recipient, entityLabel(r.entity),
        r.party, r.district, r.event, r.name, r.city, r.prov, S.fmtPostal(r.postal), r.leader, r.given,
        collapse ? merged.length : cleanReport(r.report),
        collapse ? merged.map(function (m) { return cleanReport(m.report) + " (" + m.recipient + ")"; }).join("; ") : r.part
      ].map(csvCell).join(","));
    });
    return lines.join("\r\n") + "\r\n";
  }

  var api = { renderPicker: renderPicker, renderPerson: renderPerson, toCsv: toCsv, esc: esc, money: money };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Render = api;
})(typeof self !== "undefined" ? self : this);
