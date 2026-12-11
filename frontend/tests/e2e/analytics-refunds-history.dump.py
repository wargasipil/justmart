"""Dump the sale report tables + analytic_report_builds of a JustMart SQLite DB to JSON (t_b6767742).

Usage: python refunds_tables_dump.py <justmart.db> <out.json>

Read-only (safe while the server runs: WAL). A table that does not exist yet is left out of "tables".
Rows are ordered by every column, so two dumps of the same content are byte-identical.
"""
import json
import sqlite3
import sys

db_path, out_path = sys.argv[1:3]
conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
conn.row_factory = sqlite3.Row
existing = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}


def rows(table):
    cols = [r[1] for r in conn.execute(f"PRAGMA table_info({table})")]
    order = ", ".join(cols)
    return [dict(r) for r in conn.execute(f"SELECT * FROM {table} ORDER BY {order}")]


out = {"builds": rows("analytic_report_builds") if "analytic_report_builds" in existing else [], "tables": {}}
for t in ["sale_daily_reports", "sale_item_daily_reports", "sale_refund_daily_reports"]:
    if t in existing:
        out["tables"][t] = rows(t)
pending = conn.execute("SELECT COUNT(*) FROM event_outbox WHERE done_at IS NULL").fetchone()[0]
out["pending_outbox"] = pending
with open(out_path, "w", encoding="utf-8") as f:
    json.dump(out, f, indent=1, default=str)
print(f"{out_path}: builds={[(b['name'], b['version']) for b in out['builds']]} "
      + " ".join(f"{t}={len(v)}" for t, v in out["tables"].items()) + f" pending_outbox={pending}")
