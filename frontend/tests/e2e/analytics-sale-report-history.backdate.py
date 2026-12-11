"""Backdate the sale-report history seed (analytics-sale-report-history.spec.ts, step 2 on SQLite).

Usage: python analytics-sale-report-history.backdate.py <manifest.json> <justmart.db>

Run with the server STOPPED, after `JUSTMART_SALE_REPORT_PHASE=seed` wrote the manifest. For every entry of
manifest["backdate"] it moves sales.completed_at (and refunded_at when given) to the manifest's LOCAL wall-clock
time, keeping the stored value's own fractional seconds and UTC offset (GORM writes e.g.
"2026-12-09 14:20:11.1234567+07:00"; the same text shape keeps SQLite's text comparisons and the app's parser
working, like release/seed-demo.mjs does). Refuses a stored value whose offset is not this machine's local offset:
the manifest's times are local.
"""
import json
import re
import sqlite3
import sys
import time

manifest_path, db_path = sys.argv[1], sys.argv[2]
with open(manifest_path, encoding="utf-8") as f:
    manifest = json.load(f)

off = time.localtime().tm_gmtoff
local_offset = "%s%02d:%02d" % ("+" if off >= 0 else "-", abs(off) // 3600, abs(off) % 3600 // 60)
stamp = re.compile(r"^(\d{4}-\d{2}-\d{2})([ T])(\d{2}:\d{2}:\d{2})(.*)$")


def moved(orig, target):
    m = stamp.match(orig or "")
    if not m:
        raise SystemExit(f"unexpected stored time {orig!r}")
    suffix = m.group(4)
    if not suffix.endswith(local_offset):
        raise SystemExit(f"stored time {orig!r} is not at the local offset {local_offset}")
    day, hms = target.split(" ")
    return f"{day}{m.group(2)}{hms}{suffix}"


conn = sqlite3.connect(db_path)
conn.execute("PRAGMA busy_timeout = 5000")
n = 0
for b in manifest["backdate"]:
    row = conn.execute("SELECT completed_at, refunded_at, status FROM sales WHERE id = ?", (b["saleId"],)).fetchone()
    if row is None:
        raise SystemExit(f"sale {b['saleId']} not found")
    completed = moved(row[0], b["completedAt"])
    refunded = row[1]
    if b.get("refundedAt"):
        if row[2] != "REFUNDED":
            raise SystemExit(f"sale {b['saleId']} is {row[2]}, expected REFUNDED")
        refunded = moved(row[1], b["refundedAt"])
    conn.execute("UPDATE sales SET completed_at = ?, refunded_at = ? WHERE id = ?", (completed, refunded, b["saleId"]))
    print(f"{b['saleId']}: completed {row[0]} -> {completed}" + (f"; refunded {row[1]} -> {refunded}" if b.get("refundedAt") else ""))
    n += 1
conn.commit()
print(f"backdated {n} sales")
