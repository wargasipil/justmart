"""Backdate the analytics data-layer seed (analytics-data-layer.spec.ts, step 2, SQLite).

Usage: python analytics-data-layer.backdate.py <manifest.json> <justmart.db>

Run with the server STOPPED, after `JUSTMART_DL_PHASE=seed` wrote the manifest. Moves, to the manifest's LOCAL
wall-clock time:
  - movements: the one stock_movements row of that lot and type (refuses 0 or several);
  - saleDates: sales.completed_at and every SALE movement of that sale's lines (one sale, one moment).
Each new value keeps the stored value's own fractional seconds and UTC offset (GORM writes e.g.
"2026-12-09 14:20:11.1234567+07:00"), and refuses a stored value whose offset is not this machine's local offset.

Finally it deletes analytic_report_builds' 'sale' AND 'stock' rows, so the next boot rebuilds both report tables from
the dated operational rows (the running server already folded the seed on the seed day). It refuses while any outbox
row is still undone: a pending event would be applied after the rebuild.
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

undone = conn.execute("SELECT count(*) FROM event_outbox WHERE done_at IS NULL").fetchone()[0]
if undone:
    raise SystemExit(f"{undone} outbox row(s) still undone: let the server fold them before stopping it")

for mv in manifest["movements"]:
    rows = conn.execute("SELECT id, created_at FROM stock_movements WHERE batch_id = ? AND type = ?",
                        (mv["batchId"], mv["type"])).fetchall()
    if len(rows) != 1:
        raise SystemExit(f"lot {mv['batchId']} has {len(rows)} {mv['type']} movements, expected 1")
    new = moved(rows[0][1], mv["at"])
    conn.execute("UPDATE stock_movements SET created_at = ? WHERE id = ?", (new, rows[0][0]))
    print(f"movement {mv['type']} of lot {mv['batchId']}: {rows[0][1]} -> {new}")

for s in manifest["saleDates"]:
    row = conn.execute("SELECT completed_at, status FROM sales WHERE id = ?", (s["saleId"],)).fetchone()
    if row is None or row[1] != "COMPLETED":
        raise SystemExit(f"sale {s['saleId']}: {row!r}, expected a COMPLETED sale")
    new = moved(row[0], s["at"])
    conn.execute("UPDATE sales SET completed_at = ? WHERE id = ?", (new, s["saleId"]))
    mvs = conn.execute("""SELECT sm.id, sm.created_at FROM stock_movements sm
                           WHERE sm.type = 'SALE' AND sm.sale_item_id IN (SELECT id FROM sale_items WHERE sale_id = ?)""",
                       (s["saleId"],)).fetchall()
    if not mvs:
        raise SystemExit(f"sale {s['saleId']} has no SALE movements")
    for mid, created in mvs:
        conn.execute("UPDATE stock_movements SET created_at = ? WHERE id = ?", (moved(created, s["at"]), mid))
    print(f"sale {s['saleId']}: completed {row[0]} -> {new}; {len(mvs)} SALE movement(s) moved with it")

print("analytic_report_builds before:", conn.execute("SELECT name, version FROM analytic_report_builds ORDER BY name").fetchall())
conn.execute("DELETE FROM analytic_report_builds WHERE name IN ('sale', 'stock')")
conn.commit()
print("analytic_report_builds after:", conn.execute("SELECT name, version FROM analytic_report_builds").fetchall())
