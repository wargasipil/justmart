# Upgrading a shop

A shop updates by starting a newer release on its existing database: the portable build swaps in the
downloaded `justmart.exe.new` (Pengaturan ▸ Pembaruan), the installer replaces `justmart.exe`, Docker / Fly
pull a new image. With `database.auto_migrate: true` (every turnkey config) the first boot of the new release
runs the migrations it carries. v1.7.0 → v2.0.0 is the big one: 18 migrations (00066..00083: Keuangan, the
event-fed report tables, the restaurant pack's tables, Buka/Tutup kasir), among them sqlite `00075`, which
rebuilds `users` under `NO TRANSACTION` (create `users_new`, copy, `DROP TABLE users`, rename). Migrations are
immutable, so the safety lives around them, in [internal/upgrade](../backend/internal/upgrade/upgrade.go),
called by the server's `provideDB` instead of a bare `dbmigrate.Run`.

**The promise:** a boot ends either fully upgraded, or with the data exactly as it was before the upgrade
and the shop able to keep selling. Never half.

## What a boot does

Only when the database is **not fresh** (goose has run on it) and **older** than this binary
(`dbmigrate.CurrentVersion < LatestVersion`). A fresh install, a database already at the newest version and
`auto_migrate: false` (`cmd/server migrate up` by hand) take no backup.

1. **Pre-upgrade backup.** In the backup service's own format (`backup_<ts>/` + `manifest.txt`, kind
   `pre_upgrade`, with `upgrade_from_schema` / `upgrade_to_schema` / `upgrade_from_app` / `upgrade_to_app`),
   so Pengaturan ▸ Cadangan lists it as **"Sebelum pembaruan v1.7.0 → v2.0.0"** (proto `BACKUP_KIND_PRE_UPGRADE`,
   `Backup.upgrade_from` / `upgrade_to`; the "from" release is known for schema 65 = v1.7.0 and 61 = v1.4.0,
   else it reads "skema N") and the owner can restore it like any other. It is never pruned (only `auto` is).
   SQLite: `VACUUM INTO` (a consistent copy, the WAL included). Postgres: `pg_dump` through the existing
   pg-tools resolver. Checked first: free disk in the backup folder (twice the database plus 64 MB: the
   backup, and room for a table rebuild) and, on Postgres, that a restore would be possible here (psql, a
   user that may create and rename databases: `restoreSupportPostgres`).
   **No backup = no upgrade**: the boot logs one line (Indonesian + English) and stops with exit code 3; the
   data is not touched.
2. **Marker.** `upgrade.json` naming the backup, written durably (temp file, fsync, rename) BEFORE the first
   migration: SQLite `<database>.upgrade.json` next to the file; Postgres `<backup dir>/upgrade-<dbname>.json`.
3. **Migrations** (goose, as before).
4. **Success** removes the marker (and an old failure record). **A failure** puts the backup back (below),
   removes the marker, writes a failure record and stops with **exit code 3** and one log line:
   `PEMBARUAN GAGAL, data sudah dikembalikan seperti sebelum pembaruan / UPGRADE FAILED, the data is back
   exactly as it was before the upgrade` with what failed, the backup name and both versions.
5. **A marker found at boot** means the last upgrade was cut off (power cut, killed process, Windows update
   reboot): the backup it names is put back first, then the upgrade runs again (reusing that backup). This
   covers 00075 cut between its DROP and RENAME, and any other `NO TRANSACTION` migration, without touching
   them. A marker from a cut-off FIRST install (`fresh: true`, no backup) empties the half-made schema instead,
   and refuses to if the tables a shop writes to hold a row.

Putting a backup back for an upgrade is `Backups.RestoreForUpgrade`: the restore of Pengaturan ▸ Cadangan
minus its migrate step (the data goes back AS IT WAS), its pre-restore backup and its sign-out. SQLite
replaces every table in ONE transaction on the pool's only connection (`copySQLite`), so a power cut during
the restore leaves the half-upgraded data and the marker in place, and the next boot restores again; no file
is swapped under an open handle. Postgres loads the dump into a fresh database and swaps it in by rename
(`restorePostgresDump(..., migrate=false)`).

If even the restore fails, the boot stops with **exit code 4**, keeps the marker (the next start of the same
release tries the restore again) and says not to run the previous release: the data may be half-upgraded,
and an older binary would serve it as if it were whole.

**A start right after a kill opens the file again (v2.1.1, card BF3, UPG-12).** On Windows a process killed
during the pre-upgrade `VACUUM INTO` backup can leave the next start failing once with `open db: disk I/O
error (1546)` (SQLITE_IOERR_TRUNCATE) while Windows still holds the dead process's handle; the file is intact
and opens 1-2 s later (U4 saw it in 2 of 64 kill drills). `db.Open` therefore retries a SQLite open on the
I/O-error / busy family up to 6 times, 750 ms apart, logging each try (`sqlite open failed, retrying`); any
other error (a file that is not a database) fails at once. Postgres is unchanged.

## Exit codes and going back to the previous release

| Code | Meaning | What happens next |
|---|---|---|
| 3 | the upgrade did not happen; the data is exactly as before (restored, or never touched) | portable: the previous release runs (below); service / Docker: see below |
| 4 | the upgrade failed AND the backup could not be put back | do not start the previous release; start this one again (it retries), or restore the named backup by hand |

**Portable (SQLite).** The launcher's update swap keeps the previous release as `justmart.exe.bak`. On exit
code 3 the new binary itself (`cmd/server/serve.go` → `update.RollbackAfterFailedUpgrade`) renames itself to
`justmart.exe.failed` (a running exe can be renamed, not overwritten), copies `justmart.exe.bak` back to
`justmart.exe`, drops a staged `justmart.exe.new`, and starts the previous release in its place with the
same console and arguments (env `JUSTMART_UPGRADE_ROLLED_BACK=1`, so a rollback never rolls back again). The
shop keeps selling on its restored data with no click. This has to live in the binary: the updater replaces
only `justmart.exe`, so a shop updating from v1.7.0 still runs v1.7.0's `Start Justmart.bat`. The new
launcher also reads the code (`packaging/windows/portable-template/Start Justmart.bat`): on 3 it shows the
message and, if the binary could not roll back itself, does the same swap and starts the previous release;
on 4 it says not to run the old one. Without a `justmart.exe.bak` (a shop that unzipped the new release over
its folder by hand) there is nothing to go back to: the message tells the owner the data is safe; putting the
old `justmart.exe` back is manual. The old release then offers the update again; trying it again is safe.

**Installer (Windows service, WinSW).** The installer keeps no previous binary, so there is no automatic
rollback: the service exits 3 and WinSW restarts it every 5 s. The failure record makes each restart stop at
once (no new backup, nothing touched) instead of backing up and failing again. Manual step: stop the
`justmart-server` service, reinstall the previous release's installer (or put its `justmart.exe` back), start
the service. To retry the same release (e.g. after freeing disk), delete the failure record
(`upgrade-<dbname>-failed.json` in the backup folder, or `<database>.upgrade-failed.json` for SQLite) and
restart. A record from another release (a fixed v2.0.1) is ignored, so a fixed release just upgrades.

**Docker / Fly.** Data restore and the log line only; the container exits 3 and its restart policy brings
it back, stopping at once on the failure record. Roll back by deploying the previous image tag. The image
ships `postgresql-client-18` from the PostgreSQL apt repo (bookworm's own client is 15, and pg_dump refuses a
newer server), so the pre-upgrade backup works against `docker-compose.prod.yml`'s postgres:18. Build the
image with its release (`JUSTMART_VERSION` build arg: `.env` for compose, `make docker-build VERSION=2.0.0`,
`make fly-deploy VERSION=2.0.0`): unset, the binary says "dev", Pembaruan shows "dev" and the backup reads
"Sebelum pembaruan v1.7.0 → skema 84" instead of "→ v2.0.0".

## Going back and forward again (catch-up)

Pengaturan ▸ Pembaruan ▸ Kembalikan (`RevertUpdate`), the automatic return to `justmart.exe.bak` after a failed
upgrade, or an older exe started by hand runs an OLDER build on the v2 schema. v1.7.0 sells, refunds, receives and
counts stock there, but it has no event bus: it writes no `event_outbox` row, so the event-fed tables (the Analitik
report tables and Keuangan's journal) never hear of that work. Going forward again runs no migration, so nothing
would ever fold those rows: the U3 release check found the two sales made during a revert missing from Analitik
and Keuangan.

[internal/catchup](../backend/internal/catchup/catchup.go) `Run` closes that gap at every boot (`App.prepareData`,
so also after a restore), after the report builds and before the bus starts:

1. **The mark** = the last moment a build with the bus is known to have run on this database: the latest of
   `app_settings.events_caught_up_at` (written by every boot's catch-up), the newest `event_outbox` row (every
   write the bus announces lands one in the same transaction) and the newest `analytic_report_builds.built_at`
   (a first boot builds the reports from the whole history). A row an operational table gained after the mark
   (compared to the millisecond, `common.FracEpochExpr`) was written by an older build: a build with the bus stamps
   a sale, a refund or a ledger row before it writes the event in the same transaction, and going back takes a
   restart. (A purchase order's or a lot's `updated_at` may be stamped just after its event; announcing it again is
   harmless, its fold recomputes.)
2. **What it announces** (`sale.CatchUp`, `stock.CatchUp`), with the payloads the services would have written:
   - every sale COMPLETED / REFUNDED after the mark → `sale_completed` (the warehouse's takings account as of now;
     its `settled_amount` set to `total`, as migration 00072 did for every older sale); every refund after it →
     `sale_refunded`; every lot edited after it → `batch_cost_changed` (a cost correction changes the cost of goods
     of every sale of the lot);
   - a ledger row written after it, or a receipt cancelled after it (a cancel DELETES its movements, so there is
     nothing to find by date) → `stock_daily_reports` is recomputed from the whole ledger (the SQL
     `stock.RebuildReports` runs, exact, history included); every purchase order changed after it (edited, sent,
     received, a receipt cancelled) → `purchase_order_changed`.
3. **One transaction**: the events and the new mark (now) commit together. A crash halfway leaves everything as
   it was and the next boot does it again; once committed the next boot finds nothing. The bus then applies the
   events the usual way: the report subscribers RECOMPUTE their cells and Keuangan posts once per (kind, sale,
   account), so announcing a change twice never doubles a figure. One log line when anything was found (`caught up
   with changes an older build made`, with the counts and `took_ms`); a normal boot costs four small queries.

Not caught up: a supplier payment recorded on v1.7.0 is on the order (`paid_amount`) only; v1.7.0 has no
`supplier_payments` row or account, so Keuangan never sees it (like a payment made outside the accounts). Tests:
`sale/catchup_test.go` (UPG-9, UPG-10), `stock/catchup_test.go` (UPG-11), `internal/catchup` (the mark), both
engines.

## The config key

```yaml
backup:
  # pre_upgrade: true   # default
```

`backup.pre_upgrade: false` (env `JUSTMART_BACKUP_PRE_UPGRADE=false`) is the escape hatch for a host that
cannot take the backup (no pg_dump / psql, too little disk, a managed Postgres without CREATE DATABASE): the
upgrade then runs unprotected, as before this existed, with a warning in the log. Take a backup by hand
first.

## First boot time

The first boot also rebuilds the event-fed report tables (`sale.EnsureReports` / `stock.EnsureReports`,
`metric.EnsureBuilt`) from the whole history before it serves. Measured on a big v1.7.0 shop: see
"Measurements" below.

## Tests

- [internal/upgrade/upgrade_test.go](../backend/internal/upgrade/upgrade_test.go), both engines
  (`make test-unit` / `make test-unit-postgres`; CI runs both; on Postgres they need psql + pg_dump of the
  server's major on PATH and skip without them, like the backup restore tests): a v1.7.0 pharmacy and retail
  shop boot the real app graph (`server.InitApp`) and keep every row; a deliberately failing extra migration
  (a test-only migration set) is undone; a cut right after 00075's `DROP TABLE users` (Postgres: after 00074)
  is restored and finished on the next boot; no backup = no upgrade; a fresh install takes none. Acceptance
  rows: [docs/acceptances/app/upgrade.md](acceptances/app/upgrade.md) (UPG-1..8).
- **Fixtures** [backend/internal/dbmigrate/testdata/v1.7.0](../backend/internal/dbmigrate/testdata/v1.7.0):
  `pharmacy.sqlite`, `retail.sqlite`, `pharmacy.pg.sql`, `retail.pg.sql` (pg_dump 18 plain SQL), made WITH
  v1.7.0 itself by [seedv1](../backend/internal/dbmigrate/testdata/seedv1/main.go): it starts a real v1.7.0
  binary on a throwaway SQLite file / Postgres database (127.0.0.1), seeds over that release's own API,
  stops it and moves the history about a year into the past with direct SQL. Logins: `owner@v170.local`,
  `admin@`, `kasir@`, `kasir2@`, `apoteker@` (all `v170-pass`). A restock order's lines are received by
  product id (`orderItemID`), never by position: Postgres returns the items in no fixed order, and the
  positional version failed there with `receive_exceeds_remaining` (fixed in v2.1.1, card BF3). Regenerate: `make upgrade-fixtures` (SQLite;
  for Postgres run the seeder with `-db postgres` against the dev compose, which needs `make up`). Never
  regenerate them casually: they are what v1.7.0 wrote, and the tests compare against them.
- **A big shop** for timing (U3 reuses it): `seedv1 -size big` (2 000 products, 50 000 sales by default,
  `-sales N`), written to any `-out` folder; never commit it. Sales a lot cannot cover (stock ran out) are
  discarded, so it ends with fewer than asked.

## Measurements

A big v1.7.0 pharmacy made by `seedv1 -size big` (2 000 products, 39 020 completed sales with 76 896 lines
over a year, 1 refund, 57 restock orders; 175 MB SQLite), first boot of the v2.0.0 build (2026-12-22, San's
PC, SQLite): **10.3 s until `/healthz` answers**, of which the pre-upgrade backup (`VACUUM INTO`) took 1.6 s,
the 18 migrations 0.5 s and the report-table rebuild about 6 s (sale daily 1.4 s, sale item daily 2.1 s,
stock daily 2.1 s). Peak working set 63 MB, peak private memory 101 MB. The backup needs room for one more
copy of the database (175 MB here).
