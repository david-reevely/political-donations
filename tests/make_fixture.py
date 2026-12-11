#!/usr/bin/env python3
"""
make_fixture.py — Regenerate tests/fixture.csv, a small hand-made extract in
the exact layout of Elections Canada's od_cntrbtn_de_e.csv.

Every case here exists to exercise a specific rule in search.js/render.js. The
names are invented. Run:  python3 tests/make_fixture.py
"""
import csv
import os

HEADER = ("Political Entity,Recipient ID,Recipient,Recipient last name,Recipient first name,"
          "Recipient middle initial,Political Party of Recipient,Electoral District,Electoral event,"
          "Fiscal/Election date,Form ID,Financial Report,Part Number of Return,Financial Report part,"
          "Contributor type,Contributor name,Contributor last name,Contributor first name,"
          "Contributor middle initial,Contributor City,Contributor Province,Contributor Postal code,"
          "Contribution Received date,Monetary amount,Non-Monetary amount,Contribution given through,"
          "Leadership contestant").split(",")

rows = []


def add(entity, recip, party, district, event, report, part, name, city, prov, postal,
        date, mon, nonmon=0, given="", leader=""):
    last, _, first = name.partition(",")
    # Amounts are space-padded and zero is ".00", as in the real file.
    nm = f"{float(nonmon):>12.2f}" if float(nonmon) else "            .00"
    rows.append([entity, "1", recip, "", "", "", party, district, event, date, "F", report, "2a",
                 part, "Individuals", name, last.strip(), first.strip(), "", city, prov, postal,
                 date, f"{float(mon):>12.2f}", nm, given, leader])


SC = "Statement of Contributions Received"
DIR = "Statement of Directed Contributions Received"
Q = "Political Party Financial Transactions Quarterly Return (2019)"
A = "Registered Party Financial Transactions Return (2019)"
CAND = "Candidate's Electoral Campaign Return (2019)"
LPC, NDP, CPC, GPC = ("Liberal Party of Canada", "New Democratic Party",
                      "Conservative Party of Canada", "Green Party of Canada")

# ---- Okafor: the main disambiguation case ---------------------------------
# Daniel Okafor in Ottawa, filed two ways: mixed case and all caps with an
# unspaced postal code. Both fold into one entry.
DAN = ("Okafor, Daniel", "Ottawa", "ON", "K1S 2L4")
DAN_CAPS = ("OKAFOR, DANIEL", "OTTAWA", "ON", "K1S2L4")
# The same man with a middle initial: a separate entry, suggested as a match
# (same postal code, surname and first name).
DAN_J = ("Okafor, Daniel J", "Ottawa", "ON", "K1S 2L4")
# Same postal code, different first name (a household): flagged, never suggested.
NGOZI = ("Okafor, Ngozi", "Ottawa", "ON", "K1S 2L4")
NGOZI_CAPS = ("OKAFOR, NGOZI", "OTTAWA", "ON", "K1S2L4")
# Same name as Daniel, different city: a different person, not suggested.
DAN_CGY = ("Okafor, Daniel", "Calgary", "AB", "T2N 1N4")
EMEKA = ("Okafor, Emeka", "Toronto", "ON", "M4K 1B2")

add("Registered associations", "Ottawa Centre Federal Liberal Association", LPC, "Ottawa Centre", "Annual",
    "Registered Association's Financial Transactions Return (2019)", SC, *DAN, "2025-04-17", 204.10)
# One directed $100, reported three times: the campaign's final return, its
# weekly interim report, and the party's quarterly return. Counts once.
add("Leadership contestants", "Carney, Mark Joseph", LPC, "", "",
    "Contestant's Leadership Campaign Return (2019)", DIR, *DAN, "2025-01-30", 100)
add("Leadership contestants", "Carney, Mark Joseph", LPC, "", "",
    "Leadership Campaign Weekly Financial Report - Week 4 (2019)", DIR, *DAN, "2025-01-30", 100)
add("Registered parties", LPC, LPC, "", "Quarterly", Q, DIR, *DAN, "2025-01-30", 100, leader="Mark Carney")
add("Candidates", "Ng, Priya", LPC, "Ottawa Centre", "44th general election", CAND, SC, *DAN_CAPS, "2021-09-06", 400)
add("Candidates", "Brennan, Claire", NDP, "Ottawa Centre", "43rd general election", CAND, SC, *DAN, "2019-10-02", 200)
# Quarterly and annual party returns repeating the same gift: counts once.
add("Registered parties", LPC, LPC, "", "Quarterly", Q, SC, *DAN, "2019-05-15", 100)
add("Registered parties", LPC, LPC, "", "Annual", A, SC, *DAN, "2019-05-15", 100)
for d, amt, p in [("2024-11-02", 250, LPC), ("2023-06-14", 150, LPC), ("2021-03-22", 75, GPC)]:
    add("Registered parties", p, p, "", "Quarterly", Q, SC, *DAN_J, d, amt)
    add("Registered parties", p, p, "", "Annual", A, SC, *DAN_J, d, amt)
add("Registered parties", LPC, LPC, "", "Annual", A, SC, *NGOZI, "2025-02-01", 800)
add("Registered parties", NDP, NDP, "", "Annual", A, SC, *NGOZI_CAPS, "2017-06-01", 350)
add("Registered parties", CPC, CPC, "", "Annual", A, SC, *DAN_CGY, "2015-06-01", 3000)
add("Candidates", "Smith, Pat", CPC, "Calgary Centre", "43rd general election", CAND, SC, *DAN_CGY, "2019-09-01", 50)
add("Registered parties", NDP, NDP, "", "Annual", A, SC, *EMEKA, "2022-03-03", 50)

# ---- Zylberstein: a single entry, with a non-monetary part ----------------
add("Candidates", "Lee, Ann", "Bloc Québécois", "Laurier—Sainte-Marie", "44th general election", CAND, SC,
    "Zylberstein, Rachel", "Montréal", "QC", "H2X 1Y4", "2021-08-30", 300, nonmon=150)

# ---- Tester: two genuine same-day gifts to different recipients -----------
# Same date and amount, different candidates: both must survive deduplication.
QT = ("Tester, Quinn", "Toronto", "ON", "M5V 1A1")
add("Candidates", "Adams, Alice", LPC, "Spadina", "45th general election", CAND, SC, *QT, "2025-03-01", 50)
add("Candidates", "Brown, Bob", CPC, "Spadina", "45th general election", CAND, SC, *QT, "2025-03-01", 50)

# ---- Lindqvist: two different people with identical gifts -----------------
# Same name, recipient, date and amount, different cities and postal codes.
# They stay two entries, are not suggested, and never merge into each other.
add("Registered parties", LPC, LPC, "", "Annual", A, SC, "Lindqvist, Anna", "Calgary", "AB", "T2P 1A1", "2025-02-01", 100)
add("Registered parties", LPC, LPC, "", "Annual", A, SC, "Lindqvist, Anna", "Vancouver", "BC", "V6B 1A1", "2025-02-01", 100)

out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixture.csv")
with open(out, "w", newline="", encoding="utf-8") as f:
    w = csv.writer(f)
    w.writerow(HEADER)
    w.writerows(rows)
print(f"wrote {len(rows)} rows to {out}")
