/* render.js — pure HTML-string builders for the results area.
 * No DOM access, so the Node test harness can assert on the markup.
 *
 *   renderPicker(ctx)      step 1: choose which name-and-place entries are one person
 *   renderPerson(ctx)      step 2: summary sentence, contribution strip, then the
 *                          timeline or by-recipient list
 *   toCsv(rows, collapse)  the rows currently listed, as CSV text
 */
(function (root) {
  "use strict";
  var S = (typeof module !== "undefined" && module.exports)
    ? require("./search.js") : root.Search;

  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var LEGEND = [
    ["Liberal", "#B03030"], ["Conservative", "#1A3A63"], ["Bloc Québécois", "#1F93C9"],
    ["Green", "#2E7D32"], ["NDP", "#C0560A"], ["Other", "#8A8F8E"]
  ];
  var ORDINALS = ["", "", "second", "third", "fourth", "fifth", "sixth"];
  // How a party family reads after "went to".
  var PARTY_PHRASE = { lib: "the Liberals", con: "the Conservatives", bloc: "the Bloc Québécois", grn: "the Greens", ndp: "the NDP" };

  // ---- small helpers -----------------------------------------------------
  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function money(x) {
    return "$" + (x || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function plural(n, one, many) { return n.toLocaleString() + " " + (n === 1 ? one : (many || one + "s")); }
  function amt(r) { return (r.mon || 0) + (r.nonmon || 0); }
  function sum(rows) { return rows.reduce(function (a, r) { return a + amt(r); }, 0); }
  function dateParts(d) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d || "");
    return m ? { y: +m[1], m: +m[2], d: +m[3] } : null;
  }
  function shortDate(d) { var p = dateParts(d); return p ? MONTHS[p.m - 1] + " " + p.d : "Undated"; }
  function longDate(d) { var p = dateParts(d); return p ? MONTHS[p.m - 1] + " " + p.d + ", " + p.y : "Undated"; }
  function span(lo, hi) {
    if (lo == null) return "Undated";
    return lo === hi ? String(lo) : lo + " to " + hi;
  }
  function yearsOf(rows) {
    var lo = null, hi = null;
    rows.forEach(function (r) {
      var y = S.yearOf(r);
      if (y !== null) { lo = lo === null ? y : Math.min(lo, y); hi = hi === null ? y : Math.max(hi, y); }
    });
    return { lo: lo, hi: hi };
  }
  function cleanReport(s) { return (s || "").replace(/\s*\(\d{4}\)/g, "").replace(/\s+/g, " ").trim(); }
  function place(e) { return [e.city, e.prov].filter(Boolean).join(", "); }
  function quoteList(items) {
    var q = items.map(function (s) { return "“" + esc(s) + "”"; });
    if (q.length <= 2) return q.join(" and ");
    return q.slice(0, -1).join(", ") + " and " + q[q.length - 1];
  }
  function sentence(s) { s = s.trim(); return /[.!?]$/.test(s) ? s : s + "."; }
  function dot(color) { return "<span class='dot' style='background:" + color + "'></span>"; }
  function mixBar(mix, total) {
    if (!total) return "<div class='mix'></div>";
    return "<div class='mix'>" + mix.map(function (m) {
      return "<span style='width:" + (m.amt / total * 100).toFixed(2) + "%;background:" + m.color + "'></span>";
    }).join("") + "</div>";
  }
  function svg(size, paths) {
    return "<svg aria-hidden='true' width='" + size + "' height='" + size +
      "' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'>" + paths + "</svg>";
  }
  var P_LINK = "<path d='M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1'></path><path d='M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1'></path>";
  var P_DOWN = "<path d='M12 4v11'></path><path d='M7 10l5 5 5-5'></path><path d='M5 20h14'></path>";
  var P_BACK = "<path d='M15 18l-6-6 6-6'></path>";
  var P_CHEV = "<path d='M6 9l6 6 6-6'></path>";

  // ---- describing a contribution -----------------------------------------
  var ENTITY = [
    ["parties", "registered party"], ["associations", "riding association"],
    ["leadership", "leadership contestant"], ["nomination", "nomination contestant"],
    ["candidates", "candidate"]
  ];
  function entityNoun(entity) {
    var e = (entity || "").toLowerCase();
    for (var i = 0; i < ENTITY.length; i++) if (e.indexOf(ENTITY[i][0]) !== -1) return ENTITY[i][1];
    return (entity || "").toLowerCase();
  }
  function cap(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }
  function isParty(r) { return (r.entity || "").toLowerCase().indexOf("parties") !== -1; }
  function isLeadership(r) { return (r.entity || "").toLowerCase().indexOf("leadership") !== -1; }
  function isDirected(r) { return (r.part || "").toLowerCase().indexOf("directed") !== -1; }

  // "Liberal candidate, Ottawa Centre. 44th general election."
  function recipientDesc(r) {
    var noun = entityNoun(r.entity);
    var who = isParty(r) || !r.party ? cap(noun) : S.partyFamily(r.party).label + " " + noun;
    var out = [who + (r.district ? ", " + r.district : "")];
    var ev = (r.event || "").trim();
    if (ev && (noun === "candidate" || noun === "nomination contestant")) out.push(cap(ev));
    return out;
  }
  // What is particular to this gift: directed money, how it was given, which
  // entry it was filed under, and (when showing every record) which return.
  function giftNotes(r, ctx) {
    var notes = [];
    if (isLeadership(r) && isDirected(r)) notes.push("Directed through the party");
    else if (isParty(r) && r.leader) notes.push("Directed to " + r.leader);
    if (r.given) notes.push("Given through " + r.given);
    if (r.nonmon) notes.push("Includes " + money(r.nonmon) + " non-monetary");
    if (ctx.primaryId && S.entryIdOf(r) !== ctx.primaryId) {
      var label = "Filed as “" + r.name + "”";
      if (ctx.multiPlace) label += " in " + [r.city, r.prov].filter(Boolean).join(", ");
      notes.push(label);
    }
    if (!ctx.collapse && r.report) notes.push(cleanReport(r.report));
    return notes;
  }
  function rowDesc(r, ctx) {
    var parts = recipientDesc(r);
    var ev = (r.event || "").trim();
    if (entityNoun(r.entity) === "riding association" && /^annual$/i.test(ev)) parts.push("Annual return");
    return parts.concat(giftNotes(r, ctx)).map(sentence).join(" ");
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
      var who = isLeadership(m) ? S.personName(m.recipient).split(" ").slice(-1)[0] + " campaign" : m.recipient;
      var name = esc(cleanReport(m.report) || "Return");
      return "<li>" + (kept ? "<strong>" + name + "</strong>" : name) + ", " + esc(who) + (kept ? " (kept)" : "") + "</li>";
    }).join("");
    return "<div class='filing-detail'><p>Counted once, here. What appears to be the same " +
      money(amt(r)) + " donation appears in " + r.merged.length + " returns:</p><ul>" + items + "</ul></div>";
  }

  // ---- step 1: the picker ------------------------------------------------
  function suggestionNote(sg) {
    var html = "<strong>Likely the same person:</strong> " + quoteList(sg.entries.map(function (e) { return e.name; })) +
      " are " + (sg.entries.length === 2 ? "both" : "all") + " in postal code " + esc(sg.postal) +
      (sg.city ? " in " + esc(sg.city) : "") + ".";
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
    return "<tr class='note'><td class='c-br on'></td><td class='c-note' colspan='8'><p>" + html + "</p></td></tr>";
  }

  function pickerRow(e, selected) {
    var on = !!selected[e.id], total = e.mon + e.nonmon, variants = "", bracket = e.suggestWith.length > 0;
    if (e.variants.length) {
      var shown = e.variants.slice(0, 2).map(function (v) { return "“" + esc(v) + "”"; }).join(", ");
      if (e.variants.length > 2) shown += " and " + (e.variants.length - 2) + " more";
      variants = "<div class='sub'>Also filed as " + shown + "</div>";
    }
    var shared = (!bracket && e.samePostalAs.length)
      ? "<div class='sub'>Shared with " + esc(e.samePostalAs.join(", ")) + "</div>" : "";
    var cls = [bracket ? "sg" : "", on ? "sel" : ""].filter(Boolean).join(" ");
    return "<tr" + (cls ? " class='" + cls + "'" : "") + ">" +
      "<td class='c-br" + (bracket ? " on" : "") + "'></td>" +
      "<td class='c-ck'><input type='checkbox' class='pick' id='pick-" + e.id + "' data-id='" + e.id + "'" +
      (on ? " checked" : "") + " aria-label='" + esc(e.name + ", " + (e.city || e.prov || "no city")) + "'></td>" +
      "<td class='c-name'><label for='pick-" + e.id + "'>" + esc(e.name) + "</label>" + variants + "</td>" +
      "<td class='c-place'>" + esc(place(e) || "No city recorded") + "</td>" +
      "<td class='c-postal'>" + esc(e.postal || "None") + shared + "</td>" +
      "<td class='c-mix'>" + mixBar(e.mix, total) + "</td>" +
      "<td class='c-gifts num'>" + e.n.toLocaleString() + "</td>" +
      "<td class='c-total num'>" + money(total) + "</td>" +
      "<td class='c-act'>" + span(e.minYear, e.maxYear) + "</td></tr>";
  }

  // ctx: { query, entries, selected, truncated, collapse, selection: {n, total} }
  function renderPicker(ctx) {
    var E = ctx.entries, sel = ctx.selected;
    var nSel = E.filter(function (e) { return sel[e.id]; }).length;
    var counted = E.reduce(function (a, e) { return a + e.n; }, 0);
    var p = [];
    p.push("<div class='intro'><h1>Choose matching names</h1>" +
      "<p>Found " + plural(counted, "contribution") + " for “" + esc(ctx.query) + "” in " +
      plural(E.length, "name-and-place entry", "name-and-place entries") + ".<br>" +
      "Capitalization and accent variants with the same underlying name, city and postal code are already grouped.<br>" +
      "Tick all entries you believe represent the same person.</p></div>");
    if (ctx.truncated) {
      p.push("<p class='warn'>Only the first " + S.RESULT_LIMIT.toLocaleString() +
        " matching records were loaded. Add a first name or city to narrow the search.</p>");
    }
    p.push("<div class='legend'><span>Bars show where each listed donor's money went:</span>" +
      LEGEND.map(function (l) { return "<span class='lg'><i style='background:" + l[1] + "'></i>" + esc(l[0]) + "</span>"; }).join("") +
      "</div>");
    var firstOf = {};
    (E.suggestions || []).forEach(function (sg) { firstOf[sg.entries[0].id] = sg; });
    var body = E.map(function (e) {
      return (firstOf[e.id] ? suggestionNote(firstOf[e.id]) : "") + pickerRow(e, sel);
    }).join("");
    p.push("<div class='tablewrap'><table class='picker'><thead><tr>" +
      "<th class='c-br'></th><th class='c-ck'><span class='sr'>Select</span></th><th>Contributor, as filed</th>" +
      "<th>Place</th><th>Postal code</th><th class='c-mix'>Party mix</th><th class='num'>Gifts</th>" +
      "<th class='num'>Total</th><th>Active</th></tr></thead><tbody>" + body + "</tbody></table></div>");
    var s = ctx.selection;
    p.push("<div class='selbar'>" + (nSel
      ? "<p><strong>" + plural(nSel, "entry", "entries") + " selected:</strong> " +
        (ctx.collapse
          ? plural(s.n, "contribution") + " totalling " + money(s.total) + " once duplicate filings are collapsed."
          : plural(s.n, "filed record") + " totalling " + money(s.total) + ", duplicate filings included.") + "</p>" +
        "<button type='button' class='linkbtn' data-act='clear'>Clear</button>" +
        "<button type='button' class='primary' data-act='view'>View as one person</button>"
      : "<p>Tick the entries that belong to one person.</p>" +
        "<button type='button' class='primary' data-act='view' disabled>View as one person</button>") + "</div>");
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

  // "Gave $1,479.10 in 8 contributions between 2019 and 2025.<br>Most of it, $1,204.10, went to the Liberals."
  function summarySentence(rows, collapse) {
    var total = sum(rows), y = yearsOf(rows), n = rows.length;
    var when = y.lo === null ? "" : (y.lo === y.hi ? " in " + y.lo : " between " + y.lo + " and " + y.hi);
    var first = collapse
      ? (n === 1 ? "Gave " + money(total) + " in a single contribution" + when
                 : "Gave " + money(total) + " in " + plural(n, "contribution") + when)
      : "Filed records show " + money(total) + " across " + plural(n, "record") + when;
    var mix = S.partyMix(rows), top = mix[0], second = "";
    if (top && total) {
      var to = PARTY_PHRASE[top.key] || (top.label === "No party" ? "recipients with no party" : "the " + top.label);
      if (mix.length === 1) second = (n === 1 ? "It" : "All of it") + " went to " + to + ".";
      else if (top.amt / total > 0.5) second = "Most of it, " + money(top.amt) + ", went to " + to + ".";
      else second = "The largest share, " + money(top.amt) + ", went to " + to + ".";
    }
    return esc(first) + "." + (second ? "<br>" + esc(second) : "");
  }

  function metaLines(sel, rows, ctx, multiPlace) {
    var places = [];
    sel.forEach(function (e) {
      var s = [place(e), e.postal].filter(Boolean).join(", ");
      if (s && places.indexOf(s) === -1) places.push(s);
    });
    var line1 = esc(places.join("; ") || "No address recorded") + ".";
    if (sel.length > 1) {
      line1 += " Combines " + plural(sel.length, "entry", "entries") + " you picked" +
        (sel.length <= 3 ? ", " + quoteList(sel.map(function (e) { return e.name; })) : "") + ".";
    }
    if (ctx.entries.length > 1) line1 += " <a href='#' data-act='back'>Change</a>";
    var nonmon = rows.reduce(function (a, r) { return a + (r.nonmon || 0); }, 0);
    var latest = rows.reduce(function (a, r) { return (r.date || "") > a ? r.date : a; }, "");
    var line2 = (ctx.collapse ? "Duplicate filings collapsed: collated from " + plural(ctx.rawCount, "filed report") + "."
      : "Every filed record counted, duplicates included.") +
      (nonmon ? " Includes " + money(nonmon) + " in non-monetary contributions." : "") +
      (latest ? " Latest contribution " + longDate(latest) + "." : "");
    return "<p class='meta'>" + line1 + "<br>" + esc(line2) + "</p>";
  }

  // Every contribution as a bar on a time axis: position by date, height by
  // amount, colour by party.
  function strip(rows) {
    var dated = rows.filter(function (r) { return dateParts(r.date); });
    if (!dated.length) return "";
    var y = yearsOf(dated), t0 = Date.UTC(y.lo, 0, 1), t1 = Date.UTC(y.hi + 1, 0, 1);
    var max = Math.max.apply(null, dated.map(amt)) || 1;
    function x(d) { var p = dateParts(d); return ((Date.UTC(p.y, p.m - 1, p.d) - t0) / (t1 - t0) * 100).toFixed(2); }
    var n = y.hi - y.lo + 1, step = Math.ceil(n / 9), stepPhone = Math.ceil(n / 4);
    var grid = [], axis = [];
    for (var yr = y.lo; yr <= y.hi; yr++) {
      var i = yr - y.lo, left = (i / n * 100).toFixed(2);
      grid.push("<span class='gl' style='left:" + left + "%'></span>");
      if (i % step === 0) axis.push("<span" + (i % stepPhone ? " class='ph-hide'" : "") + " style='left:" + left + "%'>" + yr + "</span>");
    }
    var bars = dated.slice().sort(function (a, b) { return amt(b) - amt(a); }).map(function (r) {
      var fam = S.partyFamily(r.party);
      var tipWho = money(amt(r)) + " to " + S.personName(r.recipient || "an unnamed recipient");
      return "<span class='bar' data-g='" + r.id + "' data-t1='" + esc(longDate(r.date)) + "' data-t2='" + esc(tipWho) +
        "' data-t3='" + esc(recipientDesc(r)[0]) + "' style='left:" + x(r.date) + "%;height:" +
        Math.max(1.5, amt(r) / max * 100).toFixed(2) + "%;background:" + fam.color + "'></span>";
    }).join("");
    var big = dated.reduce(function (a, r) { return amt(r) > amt(a) ? r : a; });
    var aria = plural(dated.length, "contribution") + " from " + y.lo + " to " + y.hi +
      ", drawn as bars sized by amount and coloured by party. The largest is " + money(amt(big)) + " to " +
      S.personName(big.recipient) + " on " + longDate(big.date) + ".";
    var total = sum(rows);
    var key = S.partyMix(rows).map(function (m) {
      return "<span class='k'><i style='background:" + m.color + "'></i>" + esc(m.label) + " <strong>" + money(m.amt) +
        "</strong> <span class='muted'>" + (total ? Math.round(m.amt / total * 100) : 0) + "%</span></span>";
    }).join("");
    return "<section class='strip' aria-label='Contributions over time'>" +
      "<div class='plot' role='img' aria-label='" + esc(aria) + "'>" + grid.join("") +
      "<div class='bars'>" + bars + "</div><div class='tip' hidden></div></div>" +
      "<div class='axis'>" + axis.join("") + "</div><div class='key'>" + key + "</div></section>";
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
      out.push("<div class='yhead'><span class='yr'>" + (cur === null ? "Undated" : cur) + "</span><span class='yt'>" + money(sum(bucket)) + "</span></div>");
      bucket.forEach(function (r) {
        out.push("<div class='tl-row' id='g-" + r.id + "'><span class='tl-date'>" + shortDate(r.date) + "</span>" +
          "<div class='tl-main'>" + dot(S.partyFamily(r.party).color) + "<div><div class='recip'>" +
          esc(r.recipient || "(unnamed recipient)") + "</div><div class='desc'>" + esc(rowDesc(r, ctx)) + "</div></div></div>" +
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
      "<span>Active</span><span class='num'>Total</span><span></span></div>";
    var body = groups.map(function (g, i) {
      var open = ctx.openGroups[g.key] !== undefined ? ctx.openGroups[g.key] : i === 0;
      var inner = g.rows.map(function (r) {
        var notes = giftNotes(r, ctx).map(sentence).join(" ");
        return "<div class='rg-row' id='g-" + r.id + "'><span class='dim'>" + longDate(r.date) + "</span>" +
          "<span class='muted small'>" + esc(notes) + "</span>" +
          "<span>" + filingsControl(r, ctx) + "</span><span class='num strong'>" + money(amt(r)) + "</span></div>" +
          filingsDetail(r, ctx);
      }).join("");
      return "<details class='rg' data-gkey='" + g.key + "'" + (open ? " open" : "") + "><summary class='rg-cols'>" +
        dot(g.fam.color) + "<span><span class='recip'>" + esc(g.recipient || "(unnamed recipient)") + "</span>" +
        "<span class='desc'>" + esc(recipientDesc(g.rows[0]).map(sentence).join(" ")) + "</span></span>" +
        "<span class='num'>" + g.rows.length + "</span><span class='dim'>" + span(g.lo, g.hi) + "</span>" +
        "<span class='num strong'>" + money(g.total) + "</span><span class='chev'>" + svg(18, P_CHEV) + "</span></summary>" +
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
    var multiPlace = Object.keys(cities).filter(Boolean).length > 1;
    var lctx = {
      collapse: ctx.collapse, openFilings: ctx.openFilings || {}, openGroups: ctx.openGroups || {}, sort: ctx.sort,
      primaryId: sel.length > 1 ? sel[0].id : null, multiPlace: multiPlace
    };
    var p = [];
    if (ctx.entries.length > 1) {
      p.push("<a href='#' class='back' data-act='back'>" + svg(16, P_BACK) + "Back to " +
        plural(ctx.entries.length, "entry", "entries") + " for “" + esc(ctx.query) + "”</a>");
    }
    if (ctx.truncated) {
      p.push("<p class='warn'>Only the first " + S.RESULT_LIMIT.toLocaleString() +
        " matching records were loaded, so these totals may be incomplete. Add a first name or city to the search.</p>");
    }
    p.push("<section class='phead'><div class='titlerow'><h1>" + esc(headline(sel, ctx.query)) + "</h1>" +
      "<div class='actions'><button type='button' class='tbtn' data-act='copy'>" + svg(18, P_LINK) + "<span>Copy link</span></button>" +
      "<button type='button' class='tbtn' data-act='csv'>" + svg(18, P_DOWN) + "<span>Export CSV</span></button></div></div>" +
      "<p class='summary'>" + summarySentence(rows, ctx.collapse) + "</p>" +
      metaLines(sel, rows, ctx, multiPlace) + "</section>");
    p.push(strip(rows));

    var families = S.partyMix(rows);
    var party = families.some(function (f) { return f.key === ctx.party; }) ? ctx.party : "all";
    var listRows = party === "all" ? rows : rows.filter(function (r) { return S.partyFamily(r.party).key === party; });
    p.push("<section class='list' aria-label='Contributions'>" + toolbar(ctx, families, party) +
      (party !== "all" ? "<p class='filtered'>Showing " + listRows.length + " of " + plural(rows.length, "contribution") +
        ", totalling " + money(sum(listRows)) + ".</p>" : "") +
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
      lines.push([r.date, (r.mon || 0).toFixed(2), (r.nonmon || 0).toFixed(2), r.recipient, cap(entityNoun(r.entity)),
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
