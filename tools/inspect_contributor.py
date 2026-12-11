#!/usr/bin/env python3
"""
inspect_contributor.py — Dump every source column for a contributor's rows so
we can see the provenance (which filer, which return, which part) behind
apparent duplicates.

Usage:
    python3 inspect_contributor.py <csv_path> "<surname>" [first-name-or-city]

Prints each matching row with all non-empty fields labelled, so you can compare
Political Entity / Recipient ID / Form ID / Financial Report / Part Number
across rows that look like duplicates.
"""
import csv
import sys

csv.field_size_limit(1 << 24)

# Columns most useful for spotting duplicate-vs-distinct; printed first.
KEYCOLS = [
    "Political Entity", "Recipient ID", "Recipient", "Political Party of Recipient",
    "Form ID", "Financial Report", "Part Number of Return", "Financial Report part",
    "Electoral event", "Contribution Received date", "Monetary amount",
    "Non-Monetary amount", "Contribution given through", "Leadership contestant",
]


def main(path, surname, extra=None):
    surname = surname.lower()
    extra = (extra or "").lower()
    with open(path, "r", encoding="utf-8-sig", newline="") as fh:
        reader = csv.reader(fh)
        header = next(reader)
        idx = {h: i for i, h in enumerate(header)}
        last_i = idx.get("Contributor last name", 16)
        name_i = idx.get("Contributor name", 15)
        city_i = idx.get("Contributor City", 19)

        n = 0
        for row in reader:
            if len(row) < len(header):
                continue
            hay = (row[last_i] + " " + row[name_i]).lower()
            if surname not in hay:
                continue
            if extra and extra not in (row[name_i] + " " + row[city_i]).lower():
                continue
            n += 1
            print("=" * 64)
            for col in KEYCOLS:
                i = idx.get(col)
                if i is not None and i < len(row) and row[i].strip():
                    print(f"  {col:28} {row[i].strip()}")
        print("=" * 64)
        print(f"{n} row(s) matched.")


if __name__ == "__main__":
    if len(sys.argv) < 3:
        sys.exit('usage: inspect_contributor.py <csv_path> "<surname>" [first-or-city]')
    main(sys.argv[1], sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else None)
