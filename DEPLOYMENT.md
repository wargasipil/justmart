# Justmart — Deployment runbook

Single-shop deployment. Justmart ships as **one self-contained binary** that
serves the web UI and the API on a single port and auto-applies its database
migrations on boot. Three turnkey distribution flavors:

- **Docker image** — for a Linux box / VM / cloud host. `docker compose up`.
- **Fly.io** — hosted single machine, SQLite on a volume. `fly deploy`.
  Note: **no receipt printing in the cloud** (see that section).
- **Windows installer** — for a pharmacy running everything on a Windows PC,
  optionally serving a few LAN registers. Double-click `JustmartSetup-*.exe`.

All embed the SPA + migrations into the binary; there is **no separate nginx,
static host, or manual migrate step**.

---

## Flavor 1 — Docker

### Prerequisites
- Docker + Docker Compose v2.

### Deploy
```sh
cp .env.example .env          # set JUSTMART_JWT_SECRET (openssl rand -hex 32) + owner creds
                              # + JUSTMART_VERSION=<the release you checked out, e.g. 2.0.0>
docker compose -f docker-compose.prod.yml up -d --build
```
- **Version stamp**: the Dockerfile's `JUSTMART_VERSION` build arg (default `dev`)
  is stamped into the binary (`-X main.version`). Compose passes it from `.env`;
  a bare build is `docker build --build-arg JUSTMART_VERSION=2.0.0 -t justmart .`.
  Unset, Pengaturan > Pembaruan shows "dev" and the pre-upgrade backup is labelled
  with the schema number instead of the release ("v1.7.0 -> skema 84").
- The `app` image (built from the repo `Dockerfile`) serves UI + `/api` on `:8080`.
- `postgres` (pinned `postgres:18`) starts first; the app waits for it healthy,
  auto-migrates, then listens. Data persists in the `justmart-pgdata` named volume.
- Secrets come from `.env` (env overrides in `internal/config`): `JUSTMART_JWT_SECRET`,
  `JUSTMART_DB_PASSWORD`, `JUSTMART_OWNER_EMAIL`, `JUSTMART_OWNER_PASSWORD`, `JUSTMART_TZ`.

Browse `http://<host>:8080`, log in as the bootstrap owner, create real OWNER
users, then change/disable the bootstrap account.

### Update
```sh
git pull
# set JUSTMART_VERSION in .env to the new release first
docker compose -f docker-compose.prod.yml up -d --build   # rebuilds image, re-migrates on boot
```

### Make shortcuts
`make docker-build VERSION=2.0.0`, `make docker-up VERSION=2.0.0`, `make docker-down`
(`VERSION` becomes the image's `JUSTMART_VERSION`; unset = `dev`).

---

## Flavor 2 — Fly.io (cloud)

Hosted deploy of the same image: **one machine, SQLite on a persistent volume,
printing disabled**. Config lives in [fly.toml](fly.toml).

### Prerequisites
`flyctl` installed + `fly auth login`.

### First deploy
```sh
# One-time: creates the app, the volume (SQLite DB + backups) and the secrets.
# Every step no-ops when it already exists, so this is safe to re-run.
make fly-setup OWNER_EMAIL=owner@justmart.com OWNER_PASSWORD='justmart123'

# (Retail or pharmacy: set JUSTMART_BUSINESS_TYPE under [env] in fly.toml - see
#  "Business type (pharmacy / retail)" below. The getresolved licence guard is a
#  different thing entirely and ships only in the licensed portable flavor.)

make fly-deploy
```
The app auto-migrates on boot and serves the UI + `/api` on one HTTPS origin.
Health: `GET /healthz` → `200 ok`.

`make fly-setup` mints `JUSTMART_JWT_SECRET` once and never rotates it (rotating
invalidates every access token in the field); re-runs only re-apply the owner
credentials. `make fly-deploy` passes `--ha=false` so Fly does not add the
standby machine it normally would — see below.

Ops shortcuts: `make fly-status` · `make fly-logs` · `make fly-ssh` (the volume
is at `/data`). Override the app/region/volume with
`FLY_APP=` / `FLY_REGION=` / `FLY_VOLUME=` / `FLY_VOLUME_SIZE=` — `FLY_APP` is
the one value that must match `app =` in [fly.toml](fly.toml).

### Single machine only (hard rule)
A Fly volume attaches to **exactly one machine**, and stock lives in SQLite. Two
machines would each get their own divergent database file. `fly.toml` pins
`min_machines_running = 1` / `auto_stop_machines = "off"`; do not scale out.

To outgrow it, switch to Fly Postgres — `fly pg create` + `fly pg attach`
provision a `justmart` user **and** database on `:5432`, which already matches
the values baked into `config.docker.yaml`, so only `JUSTMART_DB_HOST` +
`JUSTMART_DB_PASSWORD` change (and drop the `JUSTMART_DB_DRIVER=sqlite` env).

### The bootstrap owner is re-applied on EVERY boot
`EnsureBootstrapOwner` re-hashes the password, re-promotes to OWNER and
re-activates that account on every start. An **empty env var falls back to the
baked config**, so *removing* `JUSTMART_OWNER_EMAIL`/`JUSTMART_OWNER_PASSWORD`
would silently reset the owner to `owner@justmart.local` /
`change-me-on-first-login`. Therefore:

- **Keep both secrets set permanently**, with a strong password.
- Treat that account as an env-managed **break-glass owner** — its UI password
  change will be reverted on the next deploy.
- Create separate OWNER users in the UI for day-to-day work.

### Printing is NOT available in the cloud
All three print paths assume the server shares a LAN with the printer: raw-TCP
mode dials `192.168.1.100:9100`, `usb` mode needs the Windows spooler, and the
print connector speaks **h2c** (cleartext HTTP/2) so it cannot dial Fly's HTTPS
edge. `connector.mode` therefore stays `tcp` (unused) and `printer.enabled` is
false — `PrintReceipt` returns a clean `FailedPrecondition`.

Because `ConnectorService.Connect` is a `public`, **unauthenticated** stream (and
the auth interceptor is unary-only, so it structurally cannot guard a stream),
the server **refuses that stream unless `connector.mode == "connector"`**. That
keeps an internet-facing deploy from letting anyone register as the shop's
connector and receive its receipts. Enabling cloud printing later requires a
TLS-aware connector + a streaming auth interceptor + reshipping the connector.

### Timezone
`fly.toml` sets `TZ=Asia/Jakarta`. This is **load-bearing**: every "today"
boundary (dashboard tiles, daily analytics, cashier shift totals) is derived from
`time.Local`. Unset, the VM is UTC and the day rolls over at 07:00 WIB.

### Backups
`JUSTMART_BACKUP_DIR=/data/backups` (on the volume). SQLite uses `VACUUM INTO`,
so no `pg_dump` is involved. Create them in-app (OWNER → Settings → Backups) and
pull them down with `fly ssh sftp get /data/backups/<dir>/database.sqlite`.
**Backups on the volume die with the volume** — copy them off-box regularly.

The daily automatic backup runs on the machine (02:00 `TZ=Asia/Jakarta`) into `/data/backups`; restore works in-app (SQLite). Backups on the volume still die with the volume — use **Unduh** in Cadangan (or `fly ssh sftp get`) to keep copies elsewhere, and **Unggah berkas cadangan** in the restore dialog to bring one back.

### Ops
```sh
fly logs                # structured JSON logs
fly ssh console         # shell into the machine (/data is the volume)
make fly-deploy VERSION=2.0.0   # rebuild + release (stamps the version); drains in-flight requests (SIGTERM)
                                # = fly deploy --ha=false --build-arg JUSTMART_VERSION=2.0.0
```

---

## Flavor 3 — Windows installer

A self-contained `.exe` that installs the app, a **bundled PostgreSQL**, both as
auto-start Windows Services, plus a browser shortcut. Zero prerequisites for the
pharmacist. Full build + install + verification details: [packaging/windows/README.md](packaging/windows/README.md).

### Build (developer machine, Windows x64)
Needs Go 1.25+, Node 20+, and Inno Setup 6.
```powershell
make installer          # = dist-windows + packaging\windows\build-windows.ps1
# -> dist\JustmartSetup-<version>.exe
```

### Install (target PC)
Run the `.exe`. The wizard asks for the owner email/password, **network access**
(single-PC `127.0.0.1` vs LAN `0.0.0.0` + firewall rule), and ports. Post-install
initializes the DB, writes `C:\ProgramData\Justmart\config.yaml` (random
`jwt_secret` + DB password), registers + starts `justmart-postgres` and
`justmart-server`, and opens the browser.

### Topology
Editable later in `C:\ProgramData\Justmart\config.yaml` (`server.host`); run
`Restart-Service justmart-server` to apply. LAN mode adds a firewall rule for the
app port; PostgreSQL always stays bound to `127.0.0.1` (clients hit the app).

---

## Local dev (unchanged)
`make up` (Postgres) · `make run` (server on `:8080`) · `make web` (Vite on `:5173`,
proxies `/api` → `:8080`). Dev uses the Vite server, not the embedded SPA.

`make build` produces the native self-contained binary at `dist/justmart` for a
local production smoke test.

---

## Business type (pharmacy / retail / restaurant)
A shop runs as ONE business type: **pharmacy** (apotek — the catalog is "Obat",
Resep, the Apoteker role, the prescription gate at the Kasir, expired lots held
back), **retail** (toko) or **restaurant** (Menu, Bahan baku, Meja, Dapur, the
Pelayan and Dapur roles). It is set **only in the config**, never in the app:
Pengaturan has no switch.

| Flavor | Where | How to change |
|---|---|---|
| Windows installer / portable / bare binary | `config.yaml` next to the exe (installer: `C:\ProgramData\Justmart\config.yaml`): `business:` / `  type: pharmacy` | edit the line, restart the server (`Restart-Service justmart-server`, or close + reopen *Start Justmart*) |
| Docker | `.env`: `JUSTMART_BUSINESS_TYPE=pharmacy` (the baked config is read-only) | edit, `docker compose -f docker-compose.prod.yml up -d` |
| Fly.io | `fly.toml` `[env]`: `JUSTMART_BUSINESS_TYPE = 'pharmacy'` | edit, `make fly-deploy` |

`JUSTMART_BUSINESS_TYPE` overrides the file anywhere. Any word other than
`pharmacy`, `retail` or `restaurant` is a config error.

**Upgrading a shop from a build that had the Pengaturan switch:** nothing to do.
On the first start without `business.type`, the server reads the type the owner
picked in the old Pengaturan (retail when none was ever picked) and writes it
into `config.yaml` — comments, order and line endings kept — then reads only
the file from then on (the old database value stays, unused). If the file cannot
be written (Docker / Fly bake it read-only) the shop keeps running on the stored
type and logs a warning on every start asking for `JUSTMART_BUSINESS_TYPE`.

**What a type change does to existing data** — nothing is deleted or converted;
only what the app shows and allows changes:
- Products, stock, lots, sales, orders, customers, Keuangan and reports are all
  kept and work the same.
- pharmacy → retail: Resep pages and APIs are closed (prescriptions stay in the
  database and come back if the shop is switched back); the "needs prescription"
  flag on products is ignored (no Resep badge, no gate at the Kasir); expired
  lots become sellable again; a user still stored as **Apoteker** works as a
  **Kasir** until the owner changes the role (Pengguna shows a warning for it).
- retail → pharmacy: Resep and the Apoteker role appear; products flagged
  "needs prescription" need one at the Kasir (Wajib scan resep, on by default);
  expired lots are held back.
- The app name is the owner's (Pengaturan ▸ Umum): after a type change the app
  asks the owner once whether to rename it ("Ganti nama aplikasi?").

---

## Upgrading to a new release

The first start of a new release on an older database backs it up first (listed in Settings → Backups as
"Sebelum pembaruan vX → vY"), then migrates. If a migration fails, or a previous upgrade was cut off by a
power cut, the data is put back exactly as before and the process exits with **code 3** (code 4 = the
restore itself failed: do not start the old release, start this one again). The portable build then starts
the previous release by itself (`justmart.exe.bak`); the installer service and containers end with a clear
log line: put the previous release back by hand (reinstall it / the previous image tag). No backup possible
(no `pg_dump`/`psql`, disk full) = no upgrade; `backup.pre_upgrade: false` (env
`JUSTMART_BACKUP_PRE_UPGRADE=false`) skips the protection. Details: [docs/upgrade.md](docs/upgrade.md).

### The old screens at /lama (v2.0.0)

v2.0.0 serves the new screens at `/` and keeps the old ones at **`/lama`** as an emergency fallback: a
cashier who is stuck opens `http://<shop PC>:<port>/lama` and keeps selling with the same login, warehouse,
printer and open cart (a cart started in one is finished in the other). It is on by default, also for a
config.yaml written before v2.0.0 (no key = on). Turn it off with `web.legacy_ui: false` in config.yaml, or
`JUSTMART_LEGACY_UI=false` (Docker `.env`, Fly `[env]`: their config is read-only); `/lama` then opens `/`.
Details: [docs/packaging.md](docs/packaging.md) "Two web UIs".

## Daily operations
| Action | Docker | Windows |
|---|---|---|
| Logs | `docker logs -f justmart-app` (JSON via `slog`) | `C:\ProgramData\Justmart\logs\` (WinSW) + Event Viewer |
| Migrations | automatic on boot | automatic on boot |
| Backup (one-off) | OWNER → **Settings → Backups → Create**, OR `make backup` (dev compose), OR `docker compose -f docker-compose.prod.yml exec justmart-postgres-prod pg_dump ...` | OWNER → **Settings → Backups → Create**, OR `scripts\justmart-backup.bat` → `C:\ProgramData\Justmart\backups\` |
| Backup (nightly) | cron `make backup` (writes the same per-timestamp dir as the in-app button) | Task Scheduler → `justmart-backup.bat` |
| Rotate JWT secret | edit `.env`, `up -d` | edit `config.yaml`, `Restart-Service justmart-server` (invalidates sessions) |
| Reset a password | OWNER → Users → "Issue reset token" → hand token OOB → user redeems at `/reset?token=...` | same |

## Database engine (Postgres vs SQLite)
- The same binary runs on either engine, selected by `database.driver` in `config.yaml` (or `JUSTMART_DB_DRIVER`): **`postgres`** (default — the Docker / multi-user deploy documented here) or **`sqlite`** (a turnkey, zero-dependency flavor — no Postgres, no Docker; set `database.path`, e.g. `./justmart.db`, or `JUSTMART_DB_PATH`). SQLite uses a pure-Go driver, auto-migrates the same schema on boot, and is correct under concurrency via a single-writer connection. Pick SQLite for a single-PC shop that doesn't want to run Postgres; pick Postgres for anything multi-user or networked.

### Portable (SQLite, no installer)
The lightest Windows flavor: a folder you unzip and run — no install, no Postgres, no services.
- **Build**: `make portable-windows` (or `powershell -ExecutionPolicy Bypass -File packaging/windows/build-portable.ps1 [-Port 8080] [-SkipExeBuild]`). Produces `dist/justmart-portable-<ver>/` + a `.zip`. The script builds `justmart.exe` itself unless `-SkipExeBuild` is passed (reuses an existing `dist/justmart.exe`), and bakes a random per-build `jwt_secret` into the shipped `config.yaml`.
- **Contents**: `justmart.exe` (SPA + migrations embedded), `config.yaml` (SQLite, `host: 127.0.0.1`), `Start Justmart.bat` (launches the exe + opens the browser), `README.txt`. Nothing else — no `pgsql/`, no `winsw/`.
- **End user**: unzip anywhere, double-click `Start Justmart.bat` (or `justmart.exe`), browse `http://localhost:<port>`, log in with the `bootstrap.owner_email`/`owner_password` from `config.yaml`. On first run the exe creates `justmart.db` (+ `-wal`/`-shm`) and `backups/` next to itself.
- **Data / move / restore**: everything lives in the folder. Move the install = stop it and copy the folder. Back up = stop it and copy `justmart.db` (or use OWNER → Settings → Backups, which `VACUUM INTO`s a snapshot under `backups/`). Restore = stop it, replace `justmart.db` (remove stale `-wal`/`-shm`), start again.
- **Change port / owner password**: edit `config.yaml` and restart (the owner password is re-applied on every boot, so `config.yaml` is the source of truth for that account). For LAN access set `host: 0.0.0.0` and allow the exe through Windows Firewall.

### Portable, LICENSED (SQLite + getresolved licence guard)
The same portable flavor, built with the `license` build tag so the install must be activated against the getresolved licensing server before it will serve. The free portable build is unchanged and still produced by `make portable-windows`.
- **Build**: `make portable-windows-licensed` (optionally `LICENCE_ID=GR-XXXX-XXXX-XXXX-XXXX` to pre-activate an unattended install, `LICENSE_BASE_URL=…` to point at a staging server). Produces `dist/justmart-portable-licensed-<ver>/` + `.zip`, and the exe is built to `dist/justmart-licensed.exe` — a distinct name so a free binary can never be packaged into a licensed zip (or the reverse).
- **First run (the operator's experience)**: start it as usual. Instead of coming up, it opens an **activation page** in the browser and waits — paste the licence id, and Justmart starts the moment it is accepted, at which point the launcher opens the app itself. Every later start goes straight through. With no desktop, set `license.headless: true`: the page address is printed in the console window instead.
  - The launcher does **not** open `localhost:<port>` on a timer — it polls `/healthz` and opens a tab only once Justmart is really answering. So during activation you see the activation page and nothing else; there is no dead "connection refused" tab to explain away. (The app port stays closed for as long as the gate is waiting.)
- **What the guard enforces**: the licence is bound to **that PC** (moving the folder to another machine needs a new activation — release the old one first) and to the **product** (a licence for another getresolved product is refused). It keeps running for `license.grace` (default 72h) while the licensing server is **unreachable**, so a dropped connection is not an outage — but grace never extends a licence past its paid-through date, and neither a device nor a product mismatch is ever graced.
- **While running**: it re-verifies every `license.recheck_interval` (default 6h). A licence that has genuinely lapsed **stops the server**, draining in-flight requests first (an in-progress sale still commits) — it does not kill the process mid-request.
- **What to keep**: the `license\` folder next to the exe holds the activation credential and the last-good signed licence. It travels with the folder; deleting it means activating that PC again. It is **not** in a backup created via Settings → Backups (that is the database only).
- **Config** (`license:` block in `config.yaml`, all overridable via `JUSTMART_LICENSE_BASE_URL` / `_ID` / `_CACHE_DIR` / `_HEADLESS`):

  | Key | Default | Meaning |
  |---|---|---|
  | `base_url` | `https://api.getresolved.id` | licensing server root |
  | `id` | `""` | pre-seed activation; empty = ask in the browser |
  | `cache_dir` | `./license` | install token + last-good signed claim |
  | `grace` | `72h` | keep running while the server is unreachable |
  | `recheck_interval` | `6h` | how often a running server re-verifies |
  | `activation_timeout` | `0` | how long boot waits for the operator; 0 = until signalled |
  | `headless` | `false` | true = log the page URL instead of opening a browser |

- **Troubleshooting**: the console window is the log. `"justmart is not activated"` + a `url` means it is waiting for you at that address. An activation error is quoted straight from the server (`activation limit reached`, `this licence has expired`, `this licence is not for this product`). A DNS/connection error there means the PC cannot reach `base_url` — activation, unlike normal running, has no offline path.

## Backups
- **Layout (one folder per backup)** — every backup is its own per-timestamp directory under `backup.directory` (Docker: `/var/lib/justmart/backups` mounted as the `justmart-backups` named volume; Windows: `C:\ProgramData\Justmart\backups\`; dev: `./backups`):
  ```
  backup_2026-05-26_152400/
    database.sql.gz   (Postgres: pg_dump gzip; Windows .bat: plain database.sql)
    database.sqlite   (SQLite engine: VACUUM INTO snapshot — replaces database.sql.gz)
    manifest.txt      (created_at, schema_version, size_bytes, app/db version)
  ```
  Override the root with the `JUSTMART_BACKUP_DIR` env var or the `backup.directory` config key.
- **Three entry points produce identical layouts** so the OWNER's in-app list and the cron job's output are the same files:
  - **In-app** (OWNER → Settings → Backups → Create) — `BackupService.CreateBackup`; same screen lists past backups + a Delete with confirm. Refreshes every 60s.
  - **Docker / dev CLI** — `make backup` (uses the compose Postgres' bundled `pg_dump`).
  - **Windows CLI** — `C:\Program Files\Justmart\scripts\justmart-backup.bat` (uses the bundled `pg_dump.exe`).
- **Daily automatic backup**: on by default at 02:00 (server time zone = shop time), automatic backups kept 30 days; change it in OWNER → Settings → Cadangan → Jadwal. Manual and "Sebelum pulihkan" backups are never deleted automatically. A server that was off at the scheduled time makes the backup as soon as it starts. The Jadwal card shows the last run (or its error) and the next one. You no longer need the cron / Task Scheduler job for nightlies (keep it if you also ship backups off-host).
- **Restore in the app**: OWNER → Settings → Cadangan → **Pulihkan…** → choose a backup (or upload a downloaded backup file) → type the shop name. The app first makes a "Sebelum pulihkan" backup of the current data, shows other users a "Sedang memulihkan data" screen while it runs, brings the restored data up to this version, and signs everyone out. If anything fails the data is put back. A backup made by a NEWER Justmart is refused (update first).
  - **Works in-app on**: SQLite (portable, Fly, `database.driver: sqlite`), Docker Compose prod (the `justmart` DB user is a superuser and the image has `pg_dump`/`psql`), the Windows installer (bundled `pgsql\bin` + the `justmart` superuser).
  - **Manual only on**: a managed Postgres whose user cannot `CREATE DATABASE` or does not own the database, or a host without `psql`. The Cadangan card says which and links here. Use the manual steps below.
- **Manual restore** (always available). Choose by flavor:
  - **Docker (compressed)**: stop the app, restore, restart.
    ```sh
    docker compose -f docker-compose.prod.yml stop app
    gunzip < /var/lib/docker/volumes/justmart_justmart-backups/_data/backup_<TS>/database.sql.gz \
      | docker compose -f docker-compose.prod.yml exec -T postgres psql -U justmart -d justmart
    docker compose -f docker-compose.prod.yml start app
    ```
  - **Windows (uncompressed)**: stop the service, restore, restart.
    ```powershell
    Stop-Service justmart-server
    & "$env:ProgramFiles\Justmart\pgsql\bin\psql.exe" -h 127.0.0.1 -p <port> -U justmart -d justmart `
      -f "$env:ProgramData\Justmart\backups\backup_<TS>\database.sql"
    Start-Service justmart-server
    ```
  The Postgres dump is `pg_dump --clean --if-exists`, so it drops existing tables before reloading — the live DB is safe to restore over, but make sure no other clients are writing while it runs.
  - **SQLite**: the dump is a complete copy of the database file. Stop the app, replace the live DB file, restart:
    ```sh
    # stop the server first, then:
    cp backups/backup_<TS>/database.sqlite ./justmart.db   # = your database.path
    # (remove any stale ./justmart.db-wal / -shm sidecars), then start the server
    ```
- **Operational discipline**: the schedule keeps 30 days of automatic backups by default; ship the latest off-host weekly (Unduh in the app, rsync / S3 / external drive). Test restore against a fresh DB before you rely on a backup.
- **Why the Docker image is no longer distroless**: `BackupService` subprocesses `pg_dump`, which doesn't ship in `distroless/static`. The runtime base switched to `debian:bookworm-slim` + `postgresql-client-18` from the PostgreSQL apt repo (~80 MB heavier; bookworm's own client is 15, and pg_dump refuses a newer server such as the compose's postgres:18). The container still runs as a non-root UID (65532).
- **pg_dump auto-resolution**: every in-app `Create backup` looks for pg_dump in this order — system PATH → bundled next to the justmart binary (`<install>/pgsql/bin/pg_dump.exe`, the Windows installer layout — works even though the installer doesn't put that dir on PATH) → cache at `backup.pg_tools_dir` (default `%LOCALAPPDATA%\justmart\pgtools` on Windows / `~/.cache/justmart/pgtools` on Linux) → on **Windows only**, auto-download the EDB binaries zip (~75 MB) into the cache and reuse it. Linux without `postgresql-client` (and outside Docker) gets a clear "install postgresql-client" error instead of a download — apt is the right answer there. Override the cache root with `JUSTMART_PG_TOOLS_DIR`.
- **First-time Create cost on Windows dev**: the EDB zip download is **~75 MB** and has been observed taking **30+ min on slow foreign network links** before the remote occasionally drops the connection. The resolver supports **HTTP Range resume** (partial `.tmp` files survive failures) and retries up to 3 times in one Create call, so a click eventually succeeds even on flaky links. Subsequent backups use the cached binary and complete in under a second.
- **Manual escape hatch** (recommended when the auto-download is too slow): drop a `pg_dump.exe` (any recent version from a PostgreSQL Windows install) at `%LOCALAPPDATA%\justmart\pgtools\pgsql\bin\pg_dump.exe`. The resolver's step 3 (cache lookup) finds it and skips the download entirely.

## Observability
- Structured JSON logs via `log/slog`.
- Every write RPC is recorded in the `audit_log` table (`internal/auth/audit.go`):
  ```sql
  SELECT created_at, user_id, role, procedure, ok, code, message
  FROM audit_log WHERE created_at > now() - interval '24 hours' ORDER BY created_at DESC;
  ```
- No external metrics endpoint today; add a Prometheus `/metrics` in a follow-up.

## Security checklist
- Set a strong `auth.jwt_secret` (Docker: `JUSTMART_JWT_SECRET`; Windows: generated automatically).
- Change the bootstrap owner password after first login; disable the bootstrap account.
- Put TLS in front for any non-localhost exposure (the server speaks plaintext HTTP).
- PostgreSQL is reachable only from the app (no published host port in prod compose; localhost-only on Windows).
- Login rate limit: 5 attempts then ~1/min refill per email (in-process, single-node).
- Refresh tokens rotate on every Refresh; replaying a revoked token revokes the whole family.

## Multi-branch
- Supported at the data layer (Phase 8); `branches` is seeded with `MAIN`. Create more via `/branches` (OWNER).
- Frontend sends `X-Branch-Id` per RPC; switching branches reloads. Per-list branch filtering is opt-in per RPC (see CLAUDE.md "Known gaps").

## Known limitations
- ESC/POS dispatch assumes backend + printer share a LAN (raw TCP :9100).
- BPJS / e-Faktur are local stubs pending real credentials.
- No SMTP password-reset (OWNER-issued token, handed OOB).
- No HA: single-process, in-memory rate limiter; async audit-write loses queued rows on crash.
- Windows + Docker images are **unsigned**; expect SmartScreen on the installer until code-signed.
