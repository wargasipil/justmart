"""Postgres twin of analytics-sale-report-history.backdate.py (step 2 of analytics-sale-report-history.spec.ts).

Usage: python analytics-sale-report-history.backdate-pg.py <manifest.json> > backdate.sql
       psql -v ON_ERROR_STOP=1 <the app's database> < backdate.sql

The manifest's times are LOCAL wall-clock; each is written as a timestamptz literal carrying this machine's offset,
so the column holds the same instant whatever the session TimeZone is.
"""
import json
import sys
import time

manifest = json.load(open(sys.argv[1], encoding="utf-8"))
off = time.localtime().tm_gmtoff
offset = "%s%02d:%02d" % ("+" if off >= 0 else "-", abs(off) // 3600, abs(off) % 3600 // 60)
print("BEGIN;")
for b in manifest["backdate"]:
    sets = [f"completed_at = '{b['completedAt']}{offset}'::timestamptz"]
    if b.get("refundedAt"):
        sets.append(f"refunded_at = '{b['refundedAt']}{offset}'::timestamptz")
    print(f"UPDATE sales SET {', '.join(sets)} WHERE id = '{b['saleId']}';")
print("SELECT id, completed_at AT TIME ZONE 'Asia/Jakarta' AS completed_local, refunded_at AT TIME ZONE 'Asia/Jakarta' AS refunded_local, status FROM sales WHERE id IN (" +
      ", ".join(f"'{b['saleId']}'" for b in manifest["backdate"]) + ") ORDER BY completed_at;")
print("COMMIT;")
