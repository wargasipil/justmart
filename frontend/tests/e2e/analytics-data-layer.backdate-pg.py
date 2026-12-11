"""Postgres twin of analytics-data-layer.backdate.py (step 2 of the data-layer / report-page / switch-over specs).

Usage: python analytics-data-layer.backdate-pg.py <manifest.json> > backdate.sql
       psql -v ON_ERROR_STOP=1 <the app's database> < backdate.sql

Run with the server STOPPED. Same moves as the SQLite script, to the manifest's LOCAL wall-clock time (written as a
timestamptz literal carrying this machine's offset, so the column holds the same instant whatever the session
TimeZone is):
  - movements: the one stock_movements row of that lot and type (refuses 0 or several);
  - saleDates: sales.completed_at and every SALE movement of that sale's lines (refuses a sale that is not COMPLETED
    or has no SALE movement).
Then it deletes analytic_report_builds' 'sale' AND 'stock' rows, so the next boot rebuilds both report tables. It
refuses while any outbox row is still undone. One transaction: a refusal changes nothing.
"""
import json
import sys
import time

manifest = json.load(open(sys.argv[1], encoding="utf-8"))
off = time.localtime().tm_gmtoff
offset = "%s%02d:%02d" % ("+" if off >= 0 else "-", abs(off) // 3600, abs(off) % 3600 // 60)


def lit(s):
    return "'" + str(s).replace("'", "''") + "'"


print("BEGIN;")
print("""DO $$ DECLARE n int; BEGIN
  SELECT count(*) INTO n FROM event_outbox WHERE done_at IS NULL;
  IF n > 0 THEN RAISE EXCEPTION '% outbox row(s) still undone: let the server fold them before stopping it', n; END IF;
END $$;""")
for mv in manifest["movements"]:
    b, t, at = lit(mv["batchId"]), lit(mv["type"]), lit(mv["at"] + offset)
    print(f"""DO $$ DECLARE n int; BEGIN
  SELECT count(*) INTO n FROM stock_movements WHERE batch_id = {b} AND type = {t};
  IF n <> 1 THEN RAISE EXCEPTION 'lot % has % % movements, expected 1', {b}, n, {t}; END IF;
  UPDATE stock_movements SET created_at = {at}::timestamptz WHERE batch_id = {b} AND type = {t};
END $$;""")
for s in manifest["saleDates"]:
    sid, at = lit(s["saleId"]), lit(s["at"] + offset)
    print(f"""DO $$ DECLARE st text; n int; BEGIN
  SELECT status INTO st FROM sales WHERE id = {sid};
  IF st IS DISTINCT FROM 'COMPLETED' THEN RAISE EXCEPTION 'sale %: status %, expected COMPLETED', {sid}, st; END IF;
  UPDATE sales SET completed_at = {at}::timestamptz WHERE id = {sid};
  UPDATE stock_movements SET created_at = {at}::timestamptz
   WHERE type = 'SALE' AND sale_item_id IN (SELECT id FROM sale_items WHERE sale_id = {sid});
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RAISE EXCEPTION 'sale % has no SALE movements', {sid}; END IF;
END $$;""")
print("SELECT 'builds before', name, version FROM analytic_report_builds ORDER BY name;")
print("DELETE FROM analytic_report_builds WHERE name IN ('sale', 'stock');")
print("SELECT 'builds after', name, version FROM analytic_report_builds ORDER BY name;")
if manifest["saleDates"]:
    print("SELECT id, completed_at AT TIME ZONE 'Asia/Jakarta' AS completed_local FROM sales WHERE id IN (" +
          ", ".join(lit(s["saleId"]) for s in manifest["saleDates"]) + ") ORDER BY completed_at;")
print("COMMIT;")
