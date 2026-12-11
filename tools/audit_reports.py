#!/usr/bin/env python3
"""
audit_reports.py — Enumerate the universe of Elections Canada return types in
the contributions file, so we can design deduplication rules that cover every
report type (interim vs final, quarterly vs annual, directed vs ordinary), not
just the handful seen in one contributor's rows.

Low memory: only counts distinct report-type strings (a few hundred at most).

Usage:
    python3 audit_reports.py <csv_path>
"""
import csv
import sys
from collections import Counter

csv.field_size_limit(1 << 24)


def main(path):
    fr = Counter()        # Financial Report (e.g. "... Quarterly Return (2019)")
    part = Counter()      # Financial Report part
    entity = Counter()    # Political Entity
    ent_part = Counter()  # (Political Entity, Financial Report part)
    total = 0

    with open(path, "r", encoding="utf-8-sig", newline="") as fh:
        reader = csv.reader(fh)
        header = next(reader)
        idx = {h: i for i, h in enumerate(header)}
        FR = idx["Financial Report"]
        FRP = idx["Financial Report part"]
        PE = idx["Political Entity"]
        for row in reader:
            if len(row) <= FR:
                continue
            total += 1
            # Collapse the trailing "(YYYY)" template tag and "- Week N" so the
            # taxonomy groups by report *type*, not every weekly instance.
            name = row[FR]
            cut = name.find(" (")
            if cut != -1:
                name = name[:cut]
            if " - Week " in name:
                name = name.split(" - Week ")[0] + " - Week N"
            fr[name] += 1
            part[row[FRP]] += 1
            entity[row[PE]] += 1
            ent_part[(row[PE], row[FRP])] += 1

    def dump(title, counter, limit=None):
        print("\n" + title)
        print("-" * len(title))
        items = counter.most_common(limit)
        for k, v in items:
            label = " | ".join(k) if isinstance(k, tuple) else k
            print(f"  {v:>12,}  {label}")

    print(f"Total contribution rows: {total:,}")
    dump("Political Entity", entity)
    dump("Financial Report part", part)
    dump("Financial Report type (grouped)", fr, 60)
    dump("Political Entity x Report part", ent_part)


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit("usage: audit_reports.py <csv_path>")
    main(sys.argv[1])
