# CLAUDE.md — Justmart Project Memory

Living doc for Claude. Update this file whenever the stack, layout, or conventions change (new service, new dep, new top-level dir).

## Project overview
- **What**: A **dual-mode** management app — runs as either a **retail** shop or a **pharmacy/apotek**, selected in **config.yaml** (`business.type`, see "Business type + app title (config-driven) — business packs"). The retail flavor is complete; the pharmacy flavor (medicine catalog = products + **resep/prescriptions** + POS Rx enforcement + APOTEKER role + pharmacy branding/nav) is built on top. (Originally a pharmacy-only app, converted to retail, now generalized to both.)
- **Current phase**: dual-mode build-out — settings-driven mode + app title ✓ (the former license-token system was removed), APOTEKER role ✓, resep domain rebuilt ✓, POS Rx enforcement ✓, mode-aware UI/branding/nav ✓, analytics verified compatible ✓. Earlier: Phases 7–9 shipped (Indonesia integrations — ESC/POS printer ✓, e-Faktur/BPJS were **removed in the retail conversion**; multi-branch→warehouse ✓; production hardening ✓ — Login rate limit, audit log, owner-issued password reset, slog, `make backup`, `DEPLOYMENT.md`).
- **Packaging**: turnkey distribution flavors — a **Docker image** (`Dockerfile` + `docker-compose.prod.yml`), a **Windows installer** (`packaging/windows/`), a **portable SQLite zip** (`make portable-windows`), and a **licensed portable zip** (`make portable-windows-licensed` — the same portable build plus the getresolved licence guard, compiled in behind `-tags license`). All build the same **single self-contained binary** that embeds the SPA + migrations and auto-migrates on boot. See "Packaging & distribution" below and `DEPLOYMENT.md`.
- **Next phase**: open to user direction — the roadmap is closed. Live-API integrations (real BPJS HTTP client, real DJP e-Faktur web service) are the most obvious unfinished items; both require external credentials.

## Roadmap

| # | Phase | Status |
|---|---|---|
| 0 | Skeleton (Go + ConnectRPC + Postgres + React/Chakra + Buf + goose + Makefile) | ✓ shipped |
| 1 | Auth + user/role management (JWT, proto-declared role guards) | ✓ shipped |
| 2 | Inventory foundation (suppliers, medicines + price-version table, batches, stock ledger) | ✓ shipped |
| — | Frontend foundation refactor (TanStack Query + RHF + Zod + i18n + Chakra `defaultSystem`) | ✓ shipped |
| — | Refresh tokens (rotation + reuse detection; access 1h, refresh 30d) | ✓ shipped |
| 3 | POS / Sales (customers, sales, FEFO consumption, split-view cashier UI, on-screen receipt) | ✓ shipped |
| 4 | Analytics (sales / inventory / margin via Recharts; live Postgres queries) | ✓ shipped |
| 5 | Purchasing (purchase orders, supplier ledger, formal receive flow) | ✓ shipped |
| 6 | Prescriptions (Rx validation tied to a Sale, customer-linked) | ✓ shipped |
| 7 | Indonesia integrations (ESC/POS thermal ✓, e-Faktur ✓, BPJS Kesehatan ✓ stub) | ✓ shipped |
| 8 | Multi-branch (promote `branch_id` from placeholder to first-class) | ✓ shipped |
| 9 | Production hardening (rate limit, audit log, password reset, slog, backups, runbook) | ✓ shipped |
| — | Keuangan / financial accounts (accounts, ledger, report, takings accounts, supplier payment history) + in-process event bus (outbox + embedded san_message) | 🚧 branch `accounting` (not merged) |
| — | Analytics revamp: self-describing metrics owned by each service, event-fed daily report tables, one composed report page, frontend on protobuf-es v2 + connect v2 | 🚧 branch `accounting` (not merged): switched over 2026-12-10 — the old pages, `analytics_iface` and `service/analytics` are gone; wave 2: refunds (`metrics/sales/refunds`) and finance (`metrics/finance/accounts`) built; full verification green 2026-12-10 |

**Recommended sequence**: 3 → 7-printer → 4 → 5 → 6 → 7-eFaktur → 7-BPJS → 8 → 9.

Each phase's full scope, schema, RPC list, and verification plan lives in the per-user plan file (`~/.claude/plans/…`) when it becomes the active task; only this high-level table lives here. **Update this table at the start of every phase (move 🚧 pointer) and at the end (flip status to ✓ shipped).**

## Stack
| Area | Choice |
|------|--------|
| Backend language | Go (1.26+) |
| ORM | GORM (`gorm.io/gorm`, `gorm.io/driver/postgres`) |
| DB | PostgreSQL (`postgres:latest` via docker-compose) — default; or **SQLite** (pure-Go `glebarez/sqlite`) for turnkey single-binary deploys, via `database.driver: sqlite` |
| API | ConnectRPC (`connectrpc.com/connect`) over HTTP/1.1 + h2c |
| Codegen | Buf (`buf.yaml` v2, `buf.gen.yaml` v2) |
| Migrations | goose (`github.com/pressly/goose/v3`) |
| In-process events | `github.com/wargasipil/san_message` (embedded message broker) behind a transactional outbox — `internal/events`, see "Keuangan". Public module (repo `wargasipil/san_message`, v0.1.0 imported from the san_knowledge monorepo's `golang/packages/san_message`); to try an unreleased change, add a temporary `replace` to a local checkout and never commit it |
| DI (server wiring) | google/wire (`github.com/google/wire`) — compile-time; `internal/server/wire_gen.go` is generated + committed |
| Config | YAML (`gopkg.in/yaml.v3`), file path overridable via `JUSTMART_CONFIG` |
| Frontend | React 18 + TypeScript + Chakra UI v3 (`defaultSystem`) + Vite |
| Frontend RPC client | protobuf-es v2 + Connect-ES v2: `@bufbuild/protobuf` ^2, `@connectrpc/connect` ^2, `@connectrpc/connect-web` ^2 (generator `@bufbuild/protoc-gen-es`, a devDependency at the same version as `@bufbuild/protobuf`) |
| Frontend routing | `react-router-dom` v6 |
| Frontend server state | TanStack Query v5 (`@tanstack/react-query`) |
| Frontend client state | Zustand v4 (cross-cutting only) + React Context (auth) |
| Frontend forms | React Hook Form + Zod (resolvers via `@hookform/resolvers/zod`) |
| Frontend i18n | `react-i18next` (id, en) — no hard-coded user strings |
| Frontend icons | Lucide (`lucide-react`) |
| Frontend barcodes | `jsbarcode` (CODE128 → SVG; browser-side label sheets), in BOTH frontends (frontend_v2: `core/lib/barcode.ts` + `core/lib/labelSheet.ts`). **Never hand-roll the symbology table** — see "Product barcode labels" |
| Frontend toaster | Chakra v3 `createToaster` (global instance + `AppToaster` mount) |
| Charts | Recharts v2 (`recharts`) |
| Frontend component bench | Storybook 10 (`@storybook/react-vite`) + `addon-docs` + `addon-a11y` — dev-only; complements the in-app `/components` gallery |
| Storybook API mocks | MSW 2 (`msw`) + `msw-storybook-addon` 3 — dev-only; fakes ConnectRPC calls so **page** stories render with no backend (see "Page stories") |
| Browser e2e (acceptance) | san_e2e (`github.com/wargasipil/san_e2e` v0.1.0, chromedp + chrome-headless-shell) — `backend/e2e/browser`, Go only: no Node runner, no Vite dev server |
| Auth | JWT HS256 (`github.com/golang-jwt/jwt/v5`); bcrypt password hashing (`golang.org/x/crypto/bcrypt`) |
| Licensing (**licensed flavor only**) | `github.com/wargasipil/getresolved_license` — Ed25519 signed claims, device-bound, offline grace. Linked **only** under `-tags license` (see "Licensed portable flavor"); stdlib-only, no transitive deps |

## Repo layout
```
justmart/
├── Makefile                # unified entrypoint (docker, buf, go, npm targets)
├── proto/
│   ├── auth_iface/v1/      # Role enum + MethodOptions extensions (no services)
│   ├── metric_iface/v1/    # Analytic metric contract: metric/field options, groups, filters, keys (no services)
│   ├── health_iface/v1/    # HealthService
│   ├── user_iface/v1/      # User + UserService + AuthService (login/refresh/logout/me)
│   ├── inventory_iface/v1/ # Supplier, Manufacturer (pabrik), Category (kategori: group + sub-category, migration 00070), Medicine (+ MedicinePrice), Batch, StockMovement, ProductPriceTier (grosir), StockAnalyticService (stock metrics)
│   ├── customer_iface/v1/  # Customer + CustomerService
│   ├── pos_iface/v1/       # Sale, SaleItem, PaymentSource + SaleService (FEFO consumption), SaleAnalyticService (sale metrics)
│   ├── purchasing_iface/v1/ # PurchaseOrder + PurchaseReceipt + PurchasePayment services
│   ├── finance_iface/v1/   # FinanceService (Keuangan: accounts, entries, report, warehouse takings accounts), FinanceAnalyticService (finance metrics)
│   ├── prescription_iface/v1/ # Prescription + PrescriptionItem + PrescriptionService
│   ├── tax_iface/v1/       # NSFP pool + TaxInvoice (e-Faktur bookkeeping; no DJP API)
│   ├── bpjs_iface/v1/      # BpjsClaim (stub: local claim tracking, no live BPJS API)
│   ├── branch_iface/v1/    # Branch + UserBranchMembership + BranchService (DEPRECATED — superseded by warehouse_iface)
│   ├── stocktake_iface/v1/ # StocktakeSession + StocktakeLine + StocktakeService
│   ├── settings_iface/v1/  # App-wide Settings (low_stock_threshold) + SettingsService
│   ├── backup_iface/v1/    # BackupService (OWNER: Create/List/Delete/Download/Upload, schedule, Restore; public GetRestoreStatus)
│   ├── connector_iface/v1/ # ConnectorService (print connector: server-stream registration + push; ListConnectors)
│   └── warehouse_iface/v1/ # Warehouse + UserWarehouseMembership + WarehouseService + StockTransferService
├── buf.yaml                # buf v2 module config (root)
├── buf.gen.yaml            # buf v2 codegen config (root)
├── backend/                # Go service
│   ├── cmd/server/         # urfave/cli entrypoint (main.go + serve.go + migrate.go): default action serves UI + /api (auto-migrates on boot); `migrate` subcommand = goose CLI (`create` writes to disk). serve.go calls server.InitApp(..., server.SPAHandler(web.Handler()))
│   ├── cmd/connector/      # standalone Windows print connector (dials server, prints via Windows spooler); Windows-only spooler dep isolated behind //go:build windows
│   ├── cmd/justdev/        # developer CLI (urfave/cli v3): build / up / seed / reset / gen / test / check / down. Logic + tests in internal/justdev
│   ├── internal/
│   │   ├── auth/           # JWT issuer, password hash, ctx Principal, interceptor
│   │   ├── config/         # YAML loader (Server{Host,Port}, Database{…,AutoMigrate}, Auth, Bootstrap, Printer, Backup, Events) + env overrides
│   │   ├── db/             # GORM open + ping
│   │   ├── dbmigrate/      # runs embedded goose migrations on boot
│   │   ├── events/         # transactional outbox + embedded san_message broker + relay + consumers (App.Run starts it)
│   │   ├── server/         # the composition root (was cmd/server): DI via google/wire — providers.go (providers + sets + Handlers struct + root mux) + wire.go (injector InitApp, `wireinject` tag) -> wire_gen.go (GENERATED, committed); app.go = App{Boot,Run,RunListener} lifecycle. A package (not main) so the browser e2e harness builds the SAME graph
│   │   ├── maintenance/    # the restore's maintenance gate: /api middleware refusing requests with "maintenance.restoring"
│   │   ├── metric/         # analytic metric framework: reads metric_iface options, boot-time checks, request parsing, bucket keys/SQL
│   │   ├── licensegate/    # getresolved licence guard, BUILD-TAG PAIR: gate_enabled.go (//go:build license) vs gate_disabled.go (no-ops). Only the licensed flavor links the SDK
│   │   ├── business/       # the business pack (config business.type): boot Resolve (+ one-time DB->config.yaml migration), the per-pack API gate table, role aliases
│   │   ├── justdev/        # justdev's logic: build (ref resolution, temp worktree, per-commit recipe, node_modules cache) + the dev env (.justdev/), up, gen, test/check gates
│   │   │   └── devshop/    # `justdev seed`: a pharmacy/retail dev shop with two months of history, seeded over the API in-process then back-dated
│   │   ├── model/          # GORM models (User, …)
│   │   ├── printer/        # ESC/POS receipt rendering + raw-TCP dispatch
│   │   ├── web/            # embeds frontend dist (//go:embed) + SPA handler; dist/.gitkeep stub
│   │   └── service/        # ConnectRPC service implementations (Auth, Users, Health)
│   ├── gen/                # GENERATED — do not hand-edit
│   ├── migrations/         # goose .sql per engine: postgres/ (00001…) + sqlite/ (consolidated init) + embed.go
│   ├── pkgs/               # standalone helpers with no internal/ deps
│   │   └── cloudflare_tunnel/  # downloads + supervises cloudflared (see "Cloudflare tunnel")
│   └── e2e/                # integration tests (in-process httptest + real dev DB)
│       └── browser/        # browser acceptance tests (san_e2e): a throwaway shop per test, SPA read from a vite build on disk
├── frontend/               # React app
│   ├── .storybook/         # Storybook config (main.ts + preview.tsx); `make storybook`
│   │   └── public/         # MSW mockServiceWorker.js (Storybook staticDir — NOT the app's public/)
│   ├── public/             # app static files copied into dist (embedded): favicon.svg (retail) + favicon-pharmacy.svg
│   └── src/
│       ├── gen/            # GENERATED — do not hand-edit
│       ├── lib/
│       │   ├── transport.ts  # Connect transport + Bearer interceptor
│       │   ├── auth.tsx      # AuthProvider + useAuth hook
│       │   ├── clients.ts    # createClient(FooService, transport) for each service
│       │   ├── queryClient.ts # TanStack Query client + global error -> toast
│       │   ├── toaster.tsx   # AppToaster + toast.success/error/fromError
│       │   ├── i18n.ts       # react-i18next init (id + en)
│       │   ├── format.ts     # locale-aware money/date helpers
│       │   ├── dateRange.ts  # time-range model (quick ranges, absolute, shift/zoom)
│       │   └── pagination.ts # DEFAULT_PAGE_SIZE/ALL_LIMIT + usePageState helper
│       ├── stores/
│       │   └── preferences.ts # theme + locale + sidebar (Zustand, persisted)
│       ├── queries/        # one file per domain — TanStack hooks wrapping Connect clients
│       │   ├── users.ts
│       │   ├── suppliers.ts
│       │   ├── medicines.ts
│       │   ├── batches.ts
│       │   ├── stock.ts
│       │   ├── refs.ts      # resolve-by-IDs name hooks (useMedicineRefs/useSupplierRefs/useCustomerRefs/useBatchRefs)
│       │   └── backup.ts    # useBackupsQuery / useCreateBackupMutation / useDeleteBackupMutation
│       ├── locales/{en,id}.json
│       ├── components/       # + a co-located <Name>.stories.tsx per shared component
│       │   ├── AppShell.tsx          # sidebar + topbar wrapper
│       │   ├── Sidebar.tsx           # 3-state responsive sidebar
│       │   ├── TopBar.tsx            # breadcrumb trail + lang/theme/user menu chrome
│       │   ├── Breadcrumbs.tsx       # app-wide "you are here" trail (TopBar-only; URL-derived)
│       │   ├── PageHeader.tsx        # title + optional badge/description + actions
│       │   ├── EntityDrawer.tsx      # slide-over for create/edit
│       │   ├── EntityDialog.tsx      # centered-modal counterpart (same API; used by Obat form)
│       │   ├── FormField.tsx         # RHF Controller + Chakra Field (money prop -> MoneyInput)
│       │   ├── MoneyInput.tsx        # thousands-grouped integer money input (empty-at-0)
│       │   ├── SearchableSelect.tsx  # Combobox wrapper (long lists, type-to-filter)
│       │   ├── EnumSelect.tsx        # Select wrapper (short fixed enums)
│       │   ├── WarehouseSelect.tsx   # reusable warehouse picker: button -> searchable modal dialog
│       │   ├── ExportButton.tsx      # shared "Export CSV" button (async fetch-all -> downloadCsv)
│       │   ├── RouteTabs.tsx         # Chakra Tabs + react-router NavLink triggers (URL-driven tabs)
│       │   ├── Pagination.tsx        # shared list pager (Showing X–Y of N + Prev/Next + page size)
│       │   ├── BackButton.tsx        # reusable detail-page back nav (HARD RULE)
│       │   ├── ExpiryBadge.tsx       # shared days-to-expiry badge (Batches + MedicineDetail)
│       │   ├── ExpiryInput.tsx       # pack-style expiry entry (0327 = end of Mar 2027); rules in lib/expiry.ts
│       │   ├── manufacturer/         # ManufacturerListItemMobile (phone-width tappable pabrik row)
│       │   ├── products/             # ProductItem (thumbnail+name+SKU identity) · ProductItemMobile (phone-width tappable row)
│       │   ├── ErrorBoundary.tsx
│       │   └── ProtectedRoute.tsx
│       ├── routes/{Login,Dashboard,Users,Inventory,Orders}.tsx   # Orders = sales/order history
│       ├── routes/inventory/{Medicines,MedicineDetail,Suppliers,Batches,Movements,Stocktake,StocktakeDetail,Transfers}.tsx
│       ├── routes/inventory/medicineDrawers.tsx  # shared Create/Edit medicine form drawers
│       ├── routes/Warehouses.tsx     # gudang admin (OWNER); replaces Branches.tsx (dormant)
│       ├── routes/purchasing/{Purchasing,PurchaseOrdersList,SuppliersLedger,NewPurchaseOrder,PurchaseOrderDetail}.tsx
│       ├── routes/Prescriptions.tsx
│       ├── routes/dev/{Components,registry,demos}.tsx  # DEV-ONLY /components gallery
│       ├── routes/dev/{storyDocs.ts,storyDecorators.tsx}  # registry -> Storybook docs + decorators
│       ├── routes/dev/storyMocks.ts  # typed MSW handlers for Connect RPCs (page stories)
│       ├── routes/dev/fixtures.ts    # shared page-story data: product catalogs, suppliers, date helpers
│       ├── screens/          # Storybook ONLY: the desktop + mobile versions of the app
│       │   ├── {desktop,mobile}/*.stories.tsx        # full app screens (AppShell + page)
│       │   ├── scenarios/    # one module per page: routes + MSW handlers + states (shared by both device files)
│       │   └── frames.tsx · viewports.ts            # screenRender/withShell · the two viewports
│       ├── App.tsx           # picks AppShell vs bare layout (login)
│       └── main.tsx          # ErrorBoundary > QueryClient > Chakra > Auth > Router + AppToaster
│   ├── playwright.config.ts  # Playwright config (headless Chromium, single worker)
│   ├── playwright.faq.config.ts # FAQ tutorial RECORDERS (not tests; excluded from test-browser)
│   ├── tests/e2e/            # Browser E2E specs (auth, analytics, popups)
│   ├── tests/faq/            # `make faq-video` recorders -> faq/videos/<q>/tutorial.webm
│   ├── playwright.release.config.ts # release-video RECORDER (not tests; own demo instance)
│   └── tests/release/        # `make release-video` product tour -> release/video/
├── faq/                    # user-facing FAQ: videos/<q>/{question.md,tutorial.webm}
│                           #   + assets/music/ (generated bed) + tools/make_music.py
├── release/                # YouTube product tour: seed-demo.mjs + encode.mjs +
│                           #   description.mjs + demo.config.yaml + video/ (gitignored)
├── Dockerfile              # multi-stage: build SPA -> embed -> single binary -> debian:bookworm-slim + postgresql-client
├── .dockerignore
├── docker-compose.yml      # DEV: postgres:latest only (bind-mounted data/)
├── docker-compose.prod.yml # PROD: app image + pinned postgres:18 (named volume, healthcheck)
├── config.example.yaml     # template; copy to config.yaml (gitignored)
├── config.docker.yaml      # baked into the image; secrets via env overrides
├── config.yaml             # local runtime config (gitignored, lives at root)
├── .env.example            # secrets for docker-compose.prod.yml (copy to .env, gitignored)
├── packaging/windows/      # Windows installer: justmart.iss (Inno Setup), setup/uninstall.ps1,
│                           #   WinSW service template, build-windows.ps1, backup .bat, README
├── dist/                   # gitignored; build outputs (justmart, justmart.exe, JustmartSetup-*.exe)
├── .justdev/               # gitignored; justdev's DEV environment (dev config, SQLite file, events, backups, server build)
├── backups/                # gitignored; populated by `make backup`
├── DEPLOYMENT.md           # deployment runbook (Docker + Windows flavors)
├── docs/                   # acceptances/ (acceptance report) + <area>.md feature docs moved out of CLAUDE.md (sales, purchasing, inventory, finance, ...)
└── README.md
```

## Code generation
- `buf generate` (run at repo root) produces:
  - Go: `backend/gen/<pkg>/v1/*.pb.go` and `<pkg>v1connect/*.connect.go`
  - TS: `frontend/src/gen/<pkg>/v1/*_pb.ts` (messages, enums AND service descriptors; protobuf-es v2 has no `_connect.ts`)
- Generated code is **committed** to the repo (simpler for review). Do not edit by hand.
- **Proto package naming pattern (HARD RULE)**: every proto package is named `<domain>_iface.v1`. No exceptions. Examples: `health_iface.v1`, `auth_iface.v1`, `user_iface.v1`. **Do NOT create packages prefixed with `justmart.*`** — `justmart` is the project name and never appears in a proto package path. New domains get a new folder under `proto/` (e.g. `proto/inventory_iface/v1/`).
- `auth_iface.v1` is a types-only package (Role enum + MethodOptions extensions). Services that need the Role import this package.
- **TS generator: protobuf-es v2, a LOCAL plugin** (`node frontend/node_modules/@bufbuild/protoc-gen-es/bin/protoc-gen-es` in `buf.gen.yaml`, so run `cd frontend && npm install` before `buf generate`). `@bufbuild/protoc-gen-es` and `@bufbuild/protobuf` are bumped TOGETHER (code generated by one version against another runtime breaks at run time). Go plugins stay remote. `buf generate` also rewrites the line endings of every tracked Go gen file on Windows: `git checkout -- backend/gen` afterwards unless a proto changed.
- **protobuf-es v2 usage (frontend):** a message is a plain object typed `Foo` (with a `$typeName`), built with `create(FooSchema, init)`; a request/partial is `MessageInitShape<typeof FooSchema>`; `clone(FooSchema, m)`, `equals`, `toJson(FooSchema, m)`, `fromJson(FooSchema, json)` are functions; a client is `createClient(FooService, transport)` with `FooService` from `foo_pb`. A message never answers a DIFFERENT message's init as is (its `$typeName` is refused): in story mocks use `plain()` from `routes/dev/storyMocks.ts`.

## Database
- **Two engines, selectable via `database.driver`**: `postgres` (default — multi-user/server) or `sqlite` (turnkey, zero-dependency single-binary; `database.path` = the file). `db.Open` ([internal/db/db.go](backend/internal/db/db.go)) branches on it. SQLite uses the **pure-Go `github.com/glebarez/sqlite`** driver (modernc, **no cgo** — keeps the static binary + `dist-windows` cross-compile working). **Do NOT switch to `gorm.io/driver/sqlite`** (needs cgo/gcc).
- **goose owns the schema, per engine, BOTH incremental.** Migrations live in `backend/migrations/postgres/*.sql` (the canonical 00001… incremental set) and `backend/migrations/sqlite/*.sql`. SQLite's `00001_init.sql` is a **consolidated baseline through Postgres v34** (the historical schema in SQLite dialect) — **frozen; do NOT edit it for new schema**. From Postgres `00035` onward, SQLite is **incremental like Postgres**: each new Postgres `NNNNN_*.sql` gets a **same-numbered SQLite counterpart** (e.g. `00035`/`00036` exist in both dirs). This is what lets an EXISTING SQLite DB upgrade in place (`migrate up`) instead of needing a reset — editing the consolidated init never re-runs on an already-applied DB (goose tracks the version). Both sets embed via `backend/migrations/embed.go`; `migrations.FS(driver)` picks the set, `dbmigrate`/`cmd/server migrate` set the goose dialect (`postgres`|`sqlite3`) from `cfg.Database.DriverName()`. **HARD RULE: every new schema change is a new numbered file in BOTH dirs.** SQLite CHECK-constraint changes need a table-rebuild migration with `-- +goose NO TRANSACTION` + `PRAGMA foreign_keys` toggling (see `sqlite/00035_user_role_apoteker.sql`); coverage lives in `dbmigrate/sqlite_upgrade_test.go` (proves a v1→current in-place upgrade preserves data).
- **A COMMITTED MIGRATION IS IMMUTABLE (HARD RULE, machine-enforced).** Once a migration is committed it has already run in production, and goose never re-runs an applied version — so editing the file changes what NEW databases get while every EXISTING one keeps the old shape, silently, until an INSERT hits a column that only exists on fresh installs. This is not hypothetical: commit `2d0e784` ("pemasok") edited the frozen `sqlite/00001_init.sql` to add `purchase_order_items.discount_*` **and** `suppliers.address`/`bank_*` with no incrementals; the first needed repair migration `00040`, the second `00052` — and the second broke `CreateSupplier` on every pre-existing SQLite DB for months. **Never edit a migration; write a new numbered one.** When fresh DBs already have the column (SQLite has no `ADD COLUMN IF NOT EXISTS`, so a plain `ALTER TABLE` would collide there), write a **conditional Go migration** guarded by `PRAGMA table_info` — copy `00040_po_discount_backfill.go` / `00052_supplier_address_bank_backfill.go`. Two guards enforce this, both in `make test-unit`:
  - **`migrations/checksums.txt` + `TestMigrationsAreImmutable`** ([migrations/checksums_test.go](backend/migrations/checksums_test.go)) pins every migration's bytes. A changed file fails; a new file must be pinned with **`make migrate-checksums`** ([cmd/pinmigrations](backend/cmd/pinmigrations/main.go)), which is **append-only** and refuses to rewrite an existing hash. Never regenerate the manifest to make a failure go away — the failure IS the bug.
  - **`TestSQLite_FrozenBaselineConvergesWithFresh`** ([dbmigrate/sqlite_baseline_convergence_test.go](backend/internal/dbmigrate/sqlite_baseline_convergence_test.go)) pins the ORIGINAL released baseline (`dbmigrate/testdata/sqlite_init_v1.sql`, the file as of commit `3a25e39`) and asserts a legacy DB upgraded in place reaches exactly the schema of a fresh one, naming any drifted table/column. This is the semantic check — it catches a missing backfill even if the init edit itself were somehow legitimate. Don't regenerate the fixture: it is what production actually ran.
- **A migration that rebuilds a table turns `foreign_keys` back ON** (00035, 00075 users). A dbmigrate test that inserts parent-less fixture rows with `PRAGMA foreign_keys=OFF` must migrate with `goose.UpTo(db, ".", <its version>)`, never `goose.Up` — a later rebuild re-enables the FKs and the fixture's next insert fails (00064 / 00065 tests were fixed this way in R1).
- **GORM is query-only.** Do NOT use `AutoMigrate` — it causes drift with goose. (SQLite gets its UUID primary keys from a Go create-callback, `db.registerUUIDDefault`, since SQLite has no `gen_random_uuid()`; Postgres keeps the column default.)
- **Dialect-specific SQL is centralized** in [service/dialect.go](backend/internal/service/dialect.go): `rowLock` (Postgres `FOR UPDATE`; **no-op on SQLite** — correctness there comes from the single-writer pool set in `db.openSQLite`, not row locks), `likeOp` (`ILIKE`|`LIKE`), `epochExpr`, `dayKeyExpr`, `localDayKeyExpr`, `dateAddNowDays`. New raw SQL touching case-insensitive search, epoch/date math, or locking MUST route through these, not hardcode the Postgres form.
  - **Day keys: `DayKeyExpr` is for DATE columns, `LocalDayKeyExpr` for TIMESTAMPs (HARD RULE).** `DayKeyExpr` renders an instant in **UTC** on both engines (SQLite's `strftime` normalizes the stored offset away; Postgres renders a `TIMESTAMPTZ` in the session TimeZone, UTC in the shipped containers), while the Go side parses those keys with `time.ParseInLocation(…, time.Local)` and enumerates buckets from local midnights. On a UTC+7 shop that silently filed every sale between 00:00 and 07:00 local under the **previous** day (analytics Daily, `GetMyPerformance`, last-opname). Timestamps therefore go through `LocalDayKeyExpr`, which shifts by `time.Local`'s offset; `expiry_date` / `valid_from` / `valid_until` are DATE columns carrying no zone and MUST keep plain `DayKeyExpr` — shifting them would move the date.
- DSN is built from `config.yaml` — Postgres `database.{host,port,user,password,name,sslmode}`, SQLite `database.path` (`SQLiteDSN()` adds `foreign_keys`/`WAL`/`busy_timeout` pragmas).
- **Auto-migrate on boot — OFF by default (opt-in).** The server runs the embedded migrations on startup via `internal/dbmigrate` ONLY when `database.auto_migrate: true` (`ShouldAutoMigrate()` defaults false when unset). Otherwise migrate explicitly via `cmd/server migrate up` / `make migrate-up`. The turnkey configs (`config.docker.yaml`, the Windows installer's generated `config.yaml`) set `auto_migrate: true`, so Docker / Windows still self-migrate on boot (no separate step). `internal/db` must NOT call GORM `AutoMigrate`; that's GORM's, not goose's.
- Make targets `migrate-up` / `migrate-down` drive goose explicitly via the `cmd/server migrate …` subcommand; it reads the embedded FS for all commands except `create` (which writes a new `.sql` to the matching engine subdir). `make test-e2e` runs the suite on Postgres; **`make test-e2e-sqlite`** runs the same suite on a fresh SQLite file (the concurrency specs are the no-oversell gate for the lock-less model).

## Config
- Default file: `./config.yaml` (relative to the binary's CWD). Repo-canonical location: `config.yaml` at the repo root (copy from `config.example.yaml`).
- Override path: `JUSTMART_CONFIG=/path/to/config.yaml`.
- `config.yaml` is gitignored; `config.example.yaml` is committed.
- `events.dir` (env `JUSTMART_EVENTS_DIR`, default `./event_data`, CWD-relative like backups): the event bus's broker files. Docker `/var/lib/justmart/events` (config.docker.yaml), Fly `/data/events`, Windows service `%ProgramData%\Justmart\events` (WinSW env, rendered by setup.ps1), portable `./event_data`. Disposable while the app is stopped: `event_outbox` in the DB is the source of truth.
- `go -C backend run ...` puts the binary's CWD at `backend/`, NOT the repo root. The Makefile sets `JUSTMART_CONFIG=../config.yaml` for every backend recipe so the binary finds the root-level config from there. If you run the binary directly, set `JUSTMART_CONFIG` yourself or run it from a directory that has a `config.yaml` next to it.

### Cloudflare tunnel (`cloudflare_tunnel_token`)
Top-level `cloudflare_tunnel_token` (config / env / Settings ▸ Akses jarak jauh; env wins both ways, `off` disables) runs `cloudflared` under the server's lifetime via `backend/pkgs/cloudflare_tunnel`; never fatal, Windows-only today. Full section (moved verbatim): [docs/packaging.md](docs/packaging.md).

## Common commands
All commands run from the repo root (the Makefile lives there).
```sh
make up              # docker compose up -d (Postgres)
make down            # docker compose down
make reset-devel-data # wipe + reinit dev Postgres (use when fixtures get polluted)
make generate        # buf generate -> backend/gen + frontend/src/gen
make tidy            # go -C backend mod tidy
make wire            # regenerate internal/server/wire_gen.go (google/wire DI graph)
make migrate-up      # apply goose migrations
make migrate-down    # rollback one migration
make migrate-status  # show migration state
make migrate-create name=add_medicines_table   # new migration file
make discount-to-grosir        # DRY RUN: preview converting product discounts -> grosir tiers (+ CSV report)
make discount-to-grosir-apply  # perform it (deletes the converted discounts); csv=path overrides the report
make run             # API server on :8080
make test-e2e        # run Go integration tests against the dev DB
make web-install     # npm install (frontend)
make web             # Vite dev server on :5173
make storybook       # Storybook on :6006 (shared-component bench; no backend needed)
make storybook-build # static Storybook -> frontend/storybook-static/
make test-web-unit   # frontend unit tests (Node, no browser/backend)
make build           # single self-contained binary -> dist/justmart (SPA + migrations embedded)
make dist-windows    # cross-compile dist/justmart.exe (input to the Windows installer)
make dist-connector-windows # cross-compile dist/connector/justmart-connector.exe (+ config/launchers)
make docker-build    # docker build -t justmart:latest .
make docker-up       # docker compose -f docker-compose.prod.yml up -d --build
make docker-down     # tear down the prod stack
make installer       # build dist-windows + assemble the Windows installer (needs Inno Setup)
make portable-windows           # portable SQLite zip (free flavor)
make portable-windows-licensed  # portable SQLite zip WITH the licence guard (-tags license)
                                #   optional: LICENCE_ID=GR-XXXX-… pre-activates an unattended install
make dist-windows-licensed      # just the licensed exe -> dist/justmart-licensed.exe
make test-license               # the licensed flavor's own tests + a -tags license build (offline)
make justdev                    # build the developer CLI -> bin/justdev(.exe)
bin/justdev build --commit v1.7.0   # a commit's full release set -> dist/justdev/<shortsha>/ (see "Developer CLI (justdev)")
bin/justdev up [--sqlite]           # dev stack on 127.0.0.1: Postgres (compose) + backend :8091 + frontend_v2 :5176; Ctrl+C stops all + compose down
bin/justdev seed --type pharmacy|retail|restaurant [--size small|demo] [--db sqlite|pg]   # fresh dev shop, prints the dev logins
bin/justdev reset                   # wipe the DEV database (only it) and seed again
bin/justdev gen                     # buf generate + wire; line-ending churn put back; lists real changes
bin/justdev test unit|pg|e2e|acceptance|all   # pg ALWAYS ends with compose down
bin/justdev check                   # every gate a card must pass, one summary table, exit code for CI
bin/justdev down                    # stop the dev Postgres (compose down, never -v)
make dev-up / dev-up-sqlite / dev-seed type=retail / dev-reset / dev-down / gen / check   # the same through make
make fly-setup OWNER_EMAIL=... OWNER_PASSWORD=...  # one-time Fly.io provisioning (app + volume + secrets; re-runnable)
make fly-deploy      # fly deploy --ha=false (single machine — SQLite lives on one volume)
make fly-status / fly-logs / fly-ssh               # Fly.io ops
```

### Development workflow (HARD RULE)
**Clean up dev processes after verifying.** If you (the assistant) start `make run` (Go backend, binds `:8080`) or `make web` (Vite dev server, binds `:5173`) — typically with `run_in_background: true` to drive a Playwright verification — you MUST kill that process before ending the turn / reporting the task complete. Find the PID via `netstat -ano | grep ":8080.*LISTENING"` (or `:5173`) and call `taskkill //F //PID <pid>` (Windows shell) / `kill <pid>` (POSIX). Dev servers the **user** started in their own terminal are NOT in scope — only processes the assistant launched itself. Leftover processes block the user's own dev workflow; the user has had to ask "stop it" / "clean up" multiple times. Killing on exit is cheap and the user can always restart.

## Conventions
- **New RPC method**: add it to a `.proto` file under `proto/<pkg>/v1/`, run `make generate`, implement the handler in `backend/internal/service/`. An existing service needs no wiring change; a **new service** is registered in `backend/internal/server/providers.go` (see the DI rule below).
- **Server DI = google/wire (HARD RULE)**: `cmd/server` builds its object graph at **compile time** with [google/wire](https://github.com/google/wire) — no hand-written constructor chain in `serve.go`, no runtime reflection container. Three files:
  - **[providers.go](backend/internal/server/providers.go)** — every provider + the `wire.NewSet` groups (`infraSet` config/DB · `authSet` issuers/policy/interceptors · `serviceSet` the services · `httpSet` root mux + `*http.Server`), plus the **`Handlers` struct** that Wire fills via `wire.Struct(new(Handlers), "*")`. Constructors that only take `*gorm.DB` are listed **directly** in `serviceSet`; only the three needing post-construction wiring (`provideConnectorService`, `provideSaleService`, `provideSettingsService`) get a `provide*` wrapper. Distinct input types (`configPath`, `buildVersion`) exist so Wire can tell the two strings apart.
  - **[wire.go](backend/internal/server/wire.go)** (`//go:build wireinject`) — the `initApp(configPath, buildVersion) (*App, func(), error)` injector declaration. Never built into the binary.
  - **wire_gen.go** — **GENERATED, committed, do not hand-edit.** Regenerate with **`make wire`** (the wire CLI is a `tool` directive in `backend/go.mod`, so no install step).
  - **To add a service**: add a field to `Handlers`, add its constructor to `serviceSet`, mount it in `provideRootHandler`, run `make wire`. Wire fails loudly at generate time on a missing or ambiguous dependency — that compile-time error is the point.
  - **Construction vs lifecycle**: the graph builds only; boot side effects (bootstrap owner, receipt seeds, draft sweeper) live in `(*App).Boot` and serving/draining in `(*App).Run` ([app.go](backend/internal/server/app.go)). `provideDB` is the one provider with a side effect — it applies migrations when `auto_migrate` is on — and returns the cleanup that closes the pool. Don't smuggle other side effects into providers.
- **List RPC pagination (convention)**: every `List*` RPC is server-paginated. The request carries `int32 limit` + `int32 offset`; the response carries `int32 total` (the unfiltered-by-page count for the same filters). Handlers use `normPage(limit, offset)` ([service/pagination.go](backend/internal/service/pagination.go)) — default page size **25**, cap **1000** (large limits are **clamped** to 1000, not reset to the default — so `useAll*` / `ALL_LIMIT` preloads receive the full list up to 1000), `offset` floored at 0 — then a two-chain GORM pattern: an `applyFilters(q)` closure feeds both a `Count(&total)` and the paginated `Offset/Limit/Find`, so filters can't contaminate the count. Denormalized per-page data (names, stock aggregates) is batch-loaded after the page loads (an `enrich*` method), never N+1. `ListBatches` computes per-warehouse stock in SQL (`GROUP BY` + `HAVING`) so `only_in_stock` + paging + `total` stay consistent; `ListPrescriptions` paginates the base (customer-scoped) rows and applies the computed-status filter client-side over the page (`total` reflects the base rows — documented v1 limitation). **EVERY live `List*` RPC is now paginated — there are no unpaginated ones left** (the only stragglers are the dormant `branch_iface` pair). The 2026-07-31 sweep converted the last eleven: `ListProductPriceTiers` · `ListProductDiscounts` · `ListProductUnitPrices` · `ListUsers` · `ListUnitBases` · `ListBackups` · `ListReceipts` · `ListPurchaseReturns` · `ListProductPrices` · `ListUserWarehouses` · `ListLowStock`. **A new `List*` RPC ships with `limit`/`offset`/`total` from the start — "it only returns a handful of rows" is not a reason to skip it** (that argument was made for the tier/discount RPCs and rejected; the unpaginated versions silently truncated instead of failing loudly). Two things to get right when converting:
  - **Add a tiebreaker to the ORDER BY.** `created_at DESC, id DESC`, `effective_from DESC, id DESC`, `name, id` — without one, rows shuffle between pages and paging drops/duplicates them. Several of the converted handlers needed this.
  - **A bounded response is not always a pager.** Three callers legitimately ask for one big page instead of rendering `<Pagination>`, and say why inline: the unit catalog behind the Products list's Units popover (`ALL_LIMIT` — a partial catalog mis-*groups* rows rather than showing fewer), `useMyWarehousesQuery` (`ALL_LIMIT` — a selector must offer every reachable warehouse), and `searchMyWarehouses` (`limit: 20` — a search picker shows top matches). The TopBar low-stock bell shows one page and renders "Showing 1–N of TOTAL" when there are more, so the preview never reads as the whole set.
  - **The one true exception is a field embedded on another message: `Product.price_tiers`** (hydrated by `attachPriceTiers`). POS resolves the applicable tier by scanning the whole ladder for the cheapest qualifying rung, so a partial ladder would silently mis-price a sale. Paginate the admin `List*` read, never the embedded one.
  - `ListLowStock.total` is now the **full** match count (it was `len(products)` under a hard `Limit(100)`, so the bell badge maxed out at exactly "100"). Counting a `GROUP BY … HAVING` query needs the derived-table form — `Table("(?) AS t", sub).Count(&total)`.
- **New domain**: create a new `proto/<domain>_iface/v1/` folder and proto files; generated Go lands in `backend/gen/<domain>_iface/v1/` and TS in `frontend/src/gen/<domain>_iface/v1/`.
- **Frontend dev API calls**: hit `/api/...`. The backend serves Connect handlers **under `/api`** (it strips the prefix internally via `http.StripPrefix`), and the embedded SPA is served from `/`. In dev, Vite proxies `/api` → `:8080` **without rewriting** (matching prod). In production the single binary serves both UI and `/api` on one origin — no proxy, no CORS.
- **Chakra UI v3**: use **`defaultSystem`** (no custom system, no custom palette, no custom semantic tokens). Compose with other components via `asChild` (e.g. `<ChakraLink asChild><RouterLink to="/">...</RouterLink></ChakraLink>`). Brand accent is expressed via `colorPalette="blue"` on interactive components; surface and text tokens (`bg`, `bg.subtle`, `bg.muted`, `fg`, `fg.muted`, `border`, `border.muted`) come straight from `defaultSystem`.
- **Module path**: `github.com/justmart/backend` (placeholder — rename after pushing to a real Git host).
- **Migrations**: embedded via `backend/migrations/embed.go`. The `cmd/server migrate` subcommand (urfave/cli; replaces the former standalone `cmd/migrate`) calls `goose.SetBaseFS(migrations.FS)` for all commands except `create`, which still writes a new `.sql` to the on-disk `backend/migrations/` (run via `make migrate-create`, CWD = `backend/`). The server also auto-applies them on boot (`internal/dbmigrate`).
- **Postgres volume mount**: dev `docker-compose.yml` uses a **named volume** (`justmart_devel_data` mounted at `/var/lib/postgresql`, NOT `/var/lib/postgresql/data`). The named volume enables `make reset-devel-data` to wipe + recreate the dev cluster portably (`docker compose down -v` → `up -d --wait`) from cmd.exe, PowerShell, or bash. The unusual mount target (`/var/lib/postgresql` rather than `/data`) is still required for `postgres:18+`, which stores data in a version-suffixed subdirectory and refuses to start if you mount directly at `/data`. The compose's `healthcheck` (`pg_isready`) is what `--wait` polls. Prod `docker-compose.prod.yml` uses a separate named volume.

## Packaging & distribution
The app ships as **one self-contained binary** that serves the SPA + `/api` on a single port and auto-migrates on boot. Both flavors build from this binary. Full ops in [DEPLOYMENT.md](DEPLOYMENT.md); Windows specifics in [packaging/windows/README.md](packaging/windows/README.md).
- **Single binary anatomy**: `internal/web` embeds `frontend/dist` (`//go:embed all:dist`) and serves it with SPA fallback; Connect handlers mount under `/api`; migrations embed via `backend/migrations/embed.go` and run on boot; `server.host` (config) controls the bind interface (`0.0.0.0` default; `127.0.0.1` single-PC). A `/healthz` route answers liveness probes outside `/api`. `time/tzdata` is imported so `TZ` works on minimal base images (the "today" boundary uses `time.Local`).
- **Embed compile dependency (gotcha)**: `//go:embed all:dist` needs at least one file present, so `backend/internal/web/dist/.gitkeep` is committed and the rest is gitignored. A plain `go build` on a fresh checkout works but serves a "frontend not built" stub; `make build` copies the real `frontend/dist` in first. Never delete the stub.
- **Config for packaging**: secrets can come from env (`JUSTMART_JWT_SECRET`, `JUSTMART_DB_PASSWORD`, `JUSTMART_DB_HOST`, `JUSTMART_OWNER_EMAIL`, `JUSTMART_OWNER_PASSWORD`, `JUSTMART_BACKUP_DIR`, `JUSTMART_CLOUDFLARE_TUNNEL_TOKEN`) overriding the YAML — so the Docker image bakes only non-secret defaults (`config.docker.yaml`).
- **Docker**: `Dockerfile` (node build → go build with embed → **`debian:bookworm-slim` + `postgresql-client`** — switched from distroless so `BackupService` can subprocess `pg_dump`; ~80 MB heavier, runs as a non-root `justmart` UID/GID) + `docker-compose.prod.yml` (app + pinned `postgres:18`, named volumes for pgdata + `/var/lib/justmart/backups`, healthcheck, `.env` secrets). Dev `docker-compose.yml` (Postgres-only) is unchanged.
- **Windows**: `packaging/windows/` — Inno Setup (`justmart.iss`) bundles `justmart.exe` + PostgreSQL Windows binaries + WinSW; `setup.ps1` inits the DB, writes `config.yaml`, registers `justmart-postgres` (native `pg_ctl register`, NetworkService) + `justmart-server` (WinSW) services, optional firewall rule, shortcut. Built via `build-windows.ps1` (`make installer`). **Scripts must stay ASCII** — Windows PowerShell 5.1 reads `-File` as Windows-1252, so non-ASCII (em dashes, curly quotes) corrupts parsing.

### Developer CLI (justdev)
`backend/cmd/justdev` (`make justdev` → `bin/justdev`): `build --commit <ref>` builds a commit's full release set in a temp worktree (never your tree); `up / seed --type / reset / gen / test / check / down` work on the DEV env `.justdev/` (SQLite file or Postgres `justmart_dev`, logins `owner@dev.local` / `dev12345`), guarded so San's `config.yaml` / `justmart` DB are never the target; `test pg` always ends with compose down. Full section (moved verbatim): [docs/justdev.md](docs/justdev.md).

### Licensed portable flavor (portable + SQLite + getresolved licence guard)
Fourth flavor `make portable-windows-licensed`: the getresolved licence guard compiled in only under `-tags license` (`internal/licensegate` build-tag pair, `ProductKey = "justmart"` constant, fail-closed boot gate, lapse drains the server). `make test-license` is a second compilation of the tree. Full section (moved verbatim): [docs/packaging.md](docs/packaging.md).

## Testing

### Backend integration / E2E (Go)
`backend/e2e/` over-the-wire Go suite (`make test-e2e`, `e2e.SetupEnv(t)`) against the REAL dev Postgres; it resets the bootstrap owner's password on every run, so dev DB only. Full section (moved verbatim): [docs/testing.md](docs/testing.md).

### Co-located handler unit tests (Go) — HARD RULE
**Every ConnectRPC handler at `backend/internal/service/<domain>/<rpc>.go` MUST have a co-located unit test `backend/internal/service/<domain>/<rpc>_test.go` in the same directory** (e.g. `auth/login.go` → `auth/login_test.go`). **A new RPC ships with its test in the same change — no exceptions.** These complement (don't replace) the over-the-wire `e2e/` suite: they're fast and pin each handler in isolation.
- **Must pass on BOTH SQLite and Postgres (HARD RULE).** Tests MUST be engine-agnostic: go through `servicetest`, never hardcode a driver, dialect-specific SQL, a SQLite-seeded id, or assertions that depend on SQLite quirks (lax typing, `LIKE` case, `bool`-as-int). Use the `common.*` dialect helpers (`LikeOp`/`EpochExpr`/`DayKeyExpr`/`RowLock`), and resolve seeded rows at runtime (e.g. `db.Where("is_default").First(&wh)` for the MAIN warehouse) — don't paste the `00000000-…-a1` literal.
- **Run with `make test-unit`** (SQLite, fast, no live DB) and **`make test-unit-postgres`** (sets `JUSTMART_TEST_DB_DRIVER=postgres`; needs `make up` — each test gets an isolated throwaway PG **schema**, the test files are identical). **`make test-unit-all`** runs both and is the gate (what `make test-all` invokes ahead of `test-e2e`). SQLite is self-contained (no `JUSTMART_CONFIG`/server); Postgres creds default to the docker-compose values (override via `JUSTMART_DB_{HOST,PORT,USER,PASSWORD,NAME,SSLMODE}`).
- **Postgres isolation = per-test schema**: `servicetest.NewDB` (under the env var) CREATEs a unique schema, opens the pool with `options='-c search_path=<schema>,public'` (the `,public` keeps the `citext` extension — created once in public — resolvable), migrates into it, and `DROP SCHEMA … CASCADE`s on `t.Cleanup`. Tests still assume a fresh/empty DB — that holds, since each schema is migration-seeded and otherwise empty. The Makefile bounds concurrency (`-p 1 -parallel 4`) so the per-test schema churn stays under PG's default lock table.
- **Call the handler method directly** (NOT over HTTP): `svc.Login(ctx, connect.NewRequest(&pb.LoginRequest{...}))`. Assert at least the **happy path** + **one error/precondition path** where one exists. Assert codes with `connect.CodeOf(err)`, never string-match messages. Assertion lib: `github.com/stretchr/testify/require` (same as e2e).
- **Package style**: default to **black-box `package <domain>_test`** (handlers + constructors are exported). Use white-box `package <domain>` only to reach an unexported helper/const. A directory may legally hold both.
- **Shared fixtures = [internal/service/servicetest](backend/internal/service/servicetest/servicetest.go)** (imports only `auth`/`config`/`db`/`dbmigrate`/`model`/`service/user` → no import cycle from any domain test):
  - `servicetest.New(t) → (*gorm.DB, *config.Config)` — fresh throwaway DB per test (SQLite temp file by default; isolated PG schema under `JUSTMART_TEST_DB_DRIVER=postgres`) migrated via `dbmigrate.Run`. `NewDB(t,cfg)` / `NewConfig(t)` are the split forms; the engine branch is internal so test files never change.
  - `servicetest.EnsureOwner(t, db, cfg) → ownerID` — seeds the bootstrap owner (bcrypt) + grants the default-warehouse membership; returns the real `users.id`.
  - `servicetest.OwnerCtx(ctx, userID)` / `CtxAs(ctx, role, userID)` / `CtxInWarehouse(ctx, role, userID, whID)` — wrap `auth.WithPrincipal` to inject the caller principal.
- **Gotchas**: (1) **never bypass `db.Open` for SQLite** — its create-callback fills UUID PKs (Postgres uses `gen_random_uuid()`); a raw gorm open breaks every insert, so always use `servicetest.NewDB`. (2) **FK-on-caller** RPCs (e.g. `StartSale` writes `cashier_user_id → users.id`) need a real id from `EnsureOwner` passed to `OwnerCtx` — a random uuid violates the FK. (3) `resolveWarehouse` falls back to the **migration-seeded `MAIN`** warehouse, so an OWNER works with no `WarehouseID` set; only use `CtxInWarehouse` for multi-warehouse behavior. (4) **Services with extra deps**: `sale.NewSaleService(db, cfg.Printer)` (Enabled:false → print no-ops), `auth.NewAuthService(db, issuer, refresh, limiter)` (use a generous `NewLoginLimiter(1000, 0)` so `-count=N` never trips), `backup.NewBackupServiceWithDir(db, cfg, t.TempDir())`. (5) `t.Parallel()` is safe — each test owns its own throwaway DB (SQLite file / PG schema) — **except in `service/backup`, which must stay sequential**: `pg_dump` ignores the per-test schema boundary and dumps the WHOLE database, so a parallel sibling dropping its schema mid-dump kills an unrelated test with `ERROR: schema "t_testxxx_…" does not exist`. It only bites where `pg_dump` actually runs (these tests SKIP on a dev machine without it), so CI is the only place it shows. (6) In `package auth_test` mind the alias clash: `authsvc "…/service/auth"` vs `coreauth "…/internal/auth"`. (7) **Backup create/list/delete tests are the ONLY engine-aware unit tests**: on Postgres `CreateBackup` shells out to `pg_dump` (SQLite uses `VACUUM INTO`) and the dump filename differs (`database.sql.gz` vs `database.sqlite`) — they use the `requirePGDumpOrSkip(t, cfg)` + `dumpFileName(cfg)` helpers ([backup/engine_test.go](backend/internal/service/backup/engine_test.go)). Don't branch on the engine anywhere else.
- **A test date that means "now" is COMPUTED, never a literal (HARD RULE).** `prescription` pinned `IssuedAt: "2026-06-01"` (+90d default = 2026-08-30); on 2026-08-31 three tests flipped ACTIVE→EXPIRED and stayed red for weeks, dismissed as someone else's problem each time. Status there is computed against TODAY, so a literal is a time bomb whose fuse is the test's own validity window. `setup_test.go` exports `daysAgo(n)` / `dateIn(n)` — the same convention and the same names the frontend fixtures use. A literal is fine ONLY for a round-trip assertion (store a date, read it back), which is why `productdiscount`'s `2026-12-31` and `batch`'s expiries are left alone; anything feeding a status, a validity window or a filter must be relative, as `priceagreement`'s validity test already is.
- **`make test-unit-postgres` needs an EMPTY database.** Per-test schemas isolate the tables, but pointed at a DB whose `public` schema holds real data the analytics tests fail — the old (since deleted) `TestDailyMetric_EmptyRange` saw 398 units of stock it never created. Verified both ways: pristine container green, browser-suite-populated container red. `make up` and CI both hand it a clean DB, so this bites only when reusing a dev/e2e database. Don't.
- **Examples to copy**: [auth/login_test.go](backend/internal/service/auth/login_test.go) (unauth), [customer/create_customer_test.go](backend/internal/service/customer/create_customer_test.go) (simple), [sale/start_sale_test.go](backend/internal/service/sale/start_sale_test.go) (authed + warehouse).

### Browser E2E (Playwright)
The old Playwright suite in `frontend/tests/e2e/` (`make test-browser`, needs `make run` + `make web` + `JUSTMART_TEST_OWNER_PASSWORD`): helpers, selector gotchas, coverage, warehouse setup. Full section (moved verbatim): [docs/testing.md](docs/testing.md).

### Browser acceptance tests on san_e2e (`backend/e2e/browser`) — the e2e_test rows
- **The 🟫 e2e_test acceptance rows run in Go**, on [san_e2e](https://github.com/wargasipil/san_e2e) (chromedp + chrome-headless-shell): no Node runner, no Playwright, no Vite dev server. `make acceptance` runs them; standalone `go -C backend test ./e2e/browser -run TestPos -v` (first time: `go run github.com/wargasipil/san_e2e/cmd/san_e2e@v0.1.0 install`, or an installed Chrome). `SAN_E2E_HEADFUL=1 SAN_E2E_SLOWMO=300ms` to watch.
- **Every test opens its own throwaway shop** (`NewShop(t)`, [harness_test.go](backend/e2e/browser/harness_test.go)): `server.InitApp` — the SAME Wire graph and root mux the binary runs — on a fresh SQLite in `t.TempDir()`, booted (`App.Boot`: bootstrap owner, seeds, report tables) and served by `App.RunListener` on `127.0.0.1:<free port>`. Nothing reads config.yaml or a dev DB; TestMain unsets every `JUSTMART_*` env var except `JUSTMART_E2E_DIST`, forces the tunnel off and the updater disabled.
- **Two SPA builds, chosen per shop**: `NewShop(t)` serves the old SPA (`frontend/dist`,
  `JUSTMART_E2E_DIST` overrides it), `NewShop(t, V2())` serves frontend_v2
  (`frontend_v2/dist`, `JUSTMART_E2E_DIST_V2`), both read from disk through the app's own
  handler `web.HandlerFS(os.DirFS(...))`, so ONE `go test ./e2e/browser` run covers both.
  Each build is checked once, the first time a test asks for it: a build older than its
  source (src/, public/, index.html, the vite/ts/package config; for frontend_v2 also
  `frontend/src/gen` and `frontend/src/locales`, which its bundle imports) fails that test
  with the command to fix it. `make acceptance` rebuilds whichever build is stale.
- **Language**: an old-SPA shop opens pages in English (`justmart_lang=en`, every literal in
  those tests is English); a V2 shop opens them in Indonesian, so v2 tests use the shop's
  own words, the same words the acceptance rows use.
- **Page options**: `s.Page(t, tok, whID, Phone())` = 390 x 844 touch viewport,
  `Storage(map)` adds localStorage (e.g. `justmart_pos_printer`). `NoSideScroll(t, p)` is the
  phone rule (document never wider than the viewport). `s.DBPath` is the shop's SQLite file
  for the rare past no RPC can write (TRANSFER-11 back-dates two transfers).
- **Files**: `v2_<domain>_test.go` per area (warehouse, finance, reports, stock, transfer,
  agreement, pos, orders, rx, dashboard, profile, restock, settings, backup); helper names
  carry a per-file prefix (`fin`, `stk`, `sell`, `dash`, `cfg`).
- **Restore runs in-process**: on SQLite a restore copies the backup into the live file, so
  BACKUP-14/15 restore a real backup inside the test shop. They hold the restore on its first
  step ("Menunggu transaksi yang sedang berjalan") with a raw /api request whose last body
  byte is withheld, to see the "Memulihkan data" / "Sedang memulihkan data" screens.
- **Printing in a test shop**: printer.enabled is false and no connector is connected, so
  the print RPC fails and the UI shows "Struk tidak dapat dicetak"; POS-18 / ORD-7 assert the
  request (right sale, the till's saved printer) and the toast, not paper.
- **Helpers seed over the typed Connect clients** as the owner (`s.As`): `Product` (+ `Unit` for strip/box), `Stock` (one lot in MAIN), `Supplier`, `Warehouse`, `User(role, warehouses...)`, `GrosirTier`, `PercentDiscount`; `s.Login` signs in over the API and `s.Page(t, tokens, warehouseID)` opens the SPA with the tokens, active warehouse and `justmart_lang=en` in localStorage (no login form; `TestLoginForm` covers the form). A console error fails the test (same allowlist as the Playwright fixture).
- The e2e step runs 42 Go browser tests (6 old-SPA + 36 frontend_v2): ~70 s, peak private memory ~1.5 GB.
- `MaxWorkers` = 3 pages at a time (each Justmart page is 100-250 MB in the browser); `SAN_E2E_MAX_WORKERS` / `SAN_E2E_TIMEOUT` override. Failure artifacts (screenshot, page.html, steps, console, network) land in `backend/e2e/browser/e2e-artifacts/<Test>` (gitignored), or the run folder under `make acceptance`.
- `make test-e2e` / `test-e2e-sqlite` now run `./e2e` only (not `./e2e/...`), so the browser package never runs against the dev DB config.
- The Playwright specs stay (the old `make test-browser` suite) until San decides; only rows still tagged `@ID` in a spec run on the Playwright acceptance path.

### FAQ tutorial videos (`faq/`) — recordings, not tests
`faq/videos/<slug>/` = question.md + a recording of the real app (`make faq-video`, recorders in `frontend/tests/faq/`, not tests; use the `/faq-video` skill). Synthesized music bed, publishing metadata, tunnel forced `off`. Full section (moved verbatim): [docs/videos.md](docs/videos.md).

### Release video (`release/`) — the YouTube product tour
The YouTube product tour recorded against a THROWAWAY demo instance (`make release-demo` → `release-seed` → `release-video` → `release-encode`), never the dev stack. Full section (moved verbatim): [docs/videos.md](docs/videos.md).

### Acceptance report (`docs/acceptances/`) — HARD RULE
- What the app must do lives in **`docs/acceptances/<context>/<feature>.md`**: one table per file (`Id | Scenario Name | Test Type | Given | When | Then | Status | Fail Reason`), Ids `PREFIX-n`, unique and never reused. Rules, statuses (`not_tested` / `verified` / `unimplemented` / `error`) and test types (`unit_test` / `integration_test` / `component_test` / `e2e_test`): [docs/acceptances/README.md](docs/acceptances/README.md). Report: `docs/acceptances/index.md` (generated).
- **A test proves a row by carrying its Id**: Go `// acceptance: POS-1` directly above `func TestX(` — the folder decides the type: `backend/e2e/browser` = e2e_test, the rest of `backend/e2e` = integration_test, anything else = unit_test; Playwright `{ tag: "@POS-3" }` (only for a row not yet ported to Go); vitest / Storybook `@ID` at the end of the test / story name.
- **New or discussed behaviour** → decide the context file, the Test Type and the scenario → add the row as `⚪ not_tested` → write the test carrying the Id → `make acceptance ARGS="--only <Id>"`.
- **"Test" / "check" / before a release** → `make acceptance`: runs the base suites without the tagged tests, then the tagged tests per type (e2e = `go test ./e2e/browser`, a throwaway shop per test on 127.0.0.1:<free port>, after rebuilding `frontend/dist` if it is older than its source; a row still tagged in a Playwright spec runs on the old throwaway server, 127.0.0.1:18080 + :15175), then writes Status / Fail Reason into the rows. **Never set `verified` or `error` by hand.** `make acceptance-check` maps rows to tests without running anything.

### Convenience
- `make test-all` runs all three suites back-to-back: `test-unit` (co-located Go unit tests) → `test-e2e` (Go integration) → `test-browser` (Playwright).

## Frontend conventions

### Post-implementation refactor audit (HARD RULE)
**Every time a frontend implementation task finishes, run the `refactor-audit` skill (`/refactor-audit`) over the files you just touched — and if it flags them, do the refactor before reporting the task complete.** Not a separate follow-up, not "worth doing later": it's the last step of the same task. The skill lives at [.claude/skills/refactor-audit/SKILL.md](.claude/skills/refactor-audit/SKILL.md) and holds the complexity thresholds + the split destinations (`xDrawers.tsx` · `<Entity>FormFields.tsx` · per-tab files · `lib/` for pure derivation · `queries/<domain>.ts` for fetching · `components/` **+ its `registry.ts` entry** for genuinely shared pieces).
- **Scope = what this task touched**, not a repo-wide sweep. Pass the paths explicitly (`/refactor-audit routes/inventory/ProductDetail.tsx`). A full sweep is its own task, run on request.
- **The skill's audit-first default does NOT apply here** — when it's invoked as this rule, a flagged file gets refactored in the same change. Reporting "it's complex, want me to split it?" and stopping is the failure mode this rule exists to prevent.
- **The refactor stays behaviour-preserving** (see the skill's rules): no bug fixes, no renames, no copy changes riding along. Verify with `npx tsc --noEmit` before reporting done.
- Why: every large route in the codebase (POS at 1700 lines, PurchaseOrderDetail at 930) got there one "just one more section" at a time. Auditing at the end of each task is what keeps a page from silently becoming the next one.

### Image uploads = two renditions (HARD RULE)
**Every image a user uploads is stored in TWO renditions, and every avatar / table cell / list row / other fast-load surface reads the THUMBNAIL — never the original.** One implementation backs this: **[lib/imageRenditions.ts](frontend/src/lib/imageRenditions.ts)**. Do not hand-roll a second canvas resize, and never send a raw `File` over the wire.
- **`makeImageRenditions(file)` → `{ original, thumb, contentType }`** — `original` is bounded to `ORIGINAL_MAX_EDGE` (1024px longest edge, aspect kept); `thumb` is a `THUMB_EDGE` (128px) center-cropped square. Both are re-encoded JPEG at q0.85, composited onto white first so a transparent PNG doesn't come back with a black background. Client-side rejections throw `ImageRenditionError` carrying an `imageUpload.errors.*` i18n key — translate it, never print it raw.
- **The mutation does the downscale, not the call site.** `useUploadAvatarMutation` takes the raw `File` and calls `makeImageRenditions` internally ([queries/users.ts](frontend/src/queries/users.ts)), so no caller can forget the thumbnail. Model new image uploads on this shape.
- **The backend enforces it too** — `UploadAvatar` rejects a thumb-less upload with `avatar.thumb_required` and caps each rendition (`MaxAvatarBytes` 2 MiB / `MaxAvatarThumbBytes` 256 KiB, [service/user/avatar.go](backend/internal/service/user/avatar.go)). A rule the client alone enforces is a rule that decays. SVG is rejected on both sides (script-capable, and the bytes are handed back for the browser to render).
- **Reading**: the variant enum defaults to **THUMB** when unset, so a caller gets the fast path unless it explicitly opts into `ORIGINAL`. `<UserAvatar>` ([components/UserAvatar.tsx](frontend/src/components/UserAvatar.tsx)) exposes this as a `full` prop — leave it off everywhere except a genuine full-size view. A 25-row user table on originals is megabytes; on thumbs it's tens of KB.
- **Storage**: bytes live in their own table (`user_avatars`), never as a column on a hot row — GORM reads `users` with `SELECT *` on login/Me/List/Resolve, so a BLOB there would ride along on every one. The hot row carries only a denormalized `avatar_updated_at` marker (0/NULL = none), which is also the **frontend cache key**: a re-upload changes the key, so the new picture appears with no invalidate, and `version === 0` disables the fetch entirely (a user with no picture costs zero requests).

### Validation & error messages (HARD RULE)
All validation/error copy is translated; nothing user-facing is raw English (Zod default) or a raw backend string. Two layers:
- **Client-side (Zod):** a single global error map [zodErrorMap.ts](frontend/src/lib/zodErrorMap.ts) (registered once in [main.tsx](frontend/src/main.tsx) via `z.setErrorMap`) maps every Zod issue to a `validation.*` key ([locales/{en,id}.json](frontend/src/locales/en.json)). So schemas declare **plain rules** (`z.string().min(1)`, `.email()`, `z.coerce.number().min(0)`) with **NO inline message** — the map translates them. A **custom `.refine`** carries its key via `.refine(fn, { params: { i18n: "validation.foo" } })` (read by the map's `custom` branch). Never pass a literal English message to a Zod method.
- **Server-side (stable tokens):** Go handlers return field-attributable validation/uniqueness failures as **stable machine tokens** via **`common.TokenError(code, "<domain>.<reason>")`** ([service/common/errors.go](backend/internal/service/common/errors.go)) — never English prose, never a raw DB-constraint string. Uniqueness uses an engine-agnostic **pre-check** (`common.ExistsBy`) before insert/update to emit a specific `*_taken` token with `CodeAlreadyExists` (the unique index backstops the race with the same token). The frontend [serverErrors.ts](frontend/src/lib/serverErrors.ts) maps each token → `{ field?, i18nKey }`:
  - **Tier 1 (global, automatic):** `toaster.tsx`'s `describe()` runs `translateServerError(err)` first, so EVERY auto-toast translates known tokens and **genericizes** unknown token-shaped / raw-DB strings to `errors.generic` (kills raw-text leaks with zero per-form change).
  - **Tier 2 (field-level, opt-in):** a create/update form's mutation sets `meta: { silentError: true }` and the component routes `onError`/`catch` through **`useServerFormErrors(form)`** ([lib/formErrors.ts](frontend/src/lib/formErrors.ts)) → `applyServerError` sets the error on the offending field (e.g. `product.sku_taken` → the `sku` field), falling back to a toast otherwise. Wired on product/supplier/user + the 3 migrated forms; customer stays Tier-1 (no uniqueness).
- **Keep the catalog in sync:** every backend `TokenError("x.y")` must exist in `serverErrors.ts`'s `SERVER_ERRORS` (else it shows the generic toast). Tokens assert in co-located tests via `errors.As(&ce); ce.Message()` (codes + token string), green on both engines.
- **A drawer/dialog form resets on open — `useResetOnOpen(form, open, values)` ([lib/formReset.ts](frontend/src/lib/formReset.ts)) (HARD RULE):** the `useForm` call lives in the component that *renders* `<EntityDrawer>`, so it stays mounted while the drawer is closed, and RHF keeps values in a ref regardless (`shouldUnregister` is false). Without an explicit reset, cancelling a half-typed form leaves those values in the fields on the next open. **Chakra's `lazyMount`/`unmountOnExit` does NOT fix this** (it unmounts the drawer body, not the hook above it), and neither does RHF's `values` prop on an edit form — `values` only re-syncs when the object *changes*, so re-opening on the SAME record after abandoning an edit is deep-equal, skips the sync, and shows the stale draft. Wire the hook in both create and edit drawers; a handful of drawers instead inline the equivalent `useEffect(() => { if (!open) return; form.reset(…) }, [open, editing])` (e.g. [ProductPriceTierDrawer](frontend/src/routes/inventory/ProductPriceTierDrawer.tsx)) — either is fine, having neither is the bug.
- **Forms = `<FormField>` + RHF + Zod (no ad-hoc state):** every create/edit form uses `useForm` + `zodResolver` + `<FormField>` (which renders `Field.ErrorText` from `fieldState.error.message`). Do NOT hand-roll `useState` + `<Text color="red.500">` validation. `<FormField>` supports a `disabled` prop for immutable fields (e.g. a code on an edit form).

### ChakraUI-first (HARD RULE)
**Before writing any custom JSX or hand-rolled UI primitive, search the Chakra v3 component catalog (https://chakra-ui.com) and use the built-in equivalent.** Chakra ships rich components for nearly every common need: `Field` (form fields), `Input`, `Select`/`Combobox`/`NativeSelect`, `Switch`, `Checkbox`, `RadioGroup`, `Slider`, `Editable`, `Tabs`, `Table`, `Card`, `Tag`, `Badge`, `Avatar`, `Accordion`, `Tooltip`, `Popover`, `Menu`, `Drawer`, `Dialog`, `Toast`, `Steps`, `Progress`, `Stat`, `Skeleton`, `Spinner`, `Pagination`, `Pin Input`, `File Upload`, `Number Input`, `Date Picker`, `Tree View`, etc. **Compose Chakra components rather than rebuilding them.** Custom JSX is only acceptable when the requirement is genuinely outside Chakra's catalog. This rule supersedes any urge to hand-roll a UI primitive.

### No native browser dialogs (HARD RULE)
**Never use the native JavaScript dialogs `window.alert` / `window.confirm` / `window.prompt` (or the bare `alert`/`confirm`/`prompt`).** They render OS chrome that clashes with the Chakra UI. Use Chakra instead:
- **Confirmations** (archive, delete, set-default, void, etc.) → the shared **`<ConfirmDialog>`** ([components/ConfirmDialog.tsx](frontend/src/components/ConfirmDialog.tsx)) — a Chakra `Dialog.Root` wrapper. Drive it with a `pending` state: the action button sets `pending`, `<ConfirmDialog open={pending != null} onConfirm={...} onCancel={() => setPending(null)} />` runs the mutation on confirm.
- **Alerts / one-way notices** → `toast` ([lib/toaster.tsx](frontend/src/lib/toaster.tsx)).
- **Prompts (text input)** → a Chakra `Dialog` with a `Field`/`Input`, never `prompt()`.
When you touch any component that still calls a native dialog, refactor it to the above. Keep the frontend free of native dialogs.

**Dialog mount HARD RULE — never `if (!open) return null` (and never `{open && <Dialog…>}`).** A Chakra/Ark `Dialog.Root` must stay mounted and be controlled purely by its `open` prop (see `<ConfirmDialog>`). When a modal opens, Ark locks the page (`pointer-events:none` + `overflow:hidden` on `<body>`, `aria-hidden` on `#root`) and restores it only on a proper `open → false` **close transition**. If you unmount the dialog while it's still `open` — by returning `null` on close, conditionally rendering it, or navigating away — Ark never restores the lock and **the whole page freezes** (nothing clickable/typable). Always render `Dialog.Root open={open}` and guard the *content* on the data instead (`<Dialog.Content>{record && (<>…</>)}</Dialog.Content>`). For the unavoidable case of routing away while a dialog is open (e.g. POS "Buat resep baru"), close the dialog first AND release the residual lock manually before navigating (**`releaseModalBodyLock` in [lib/modalLock.ts](frontend/src/lib/modalLock.ts)** — import it, don't re-implement it; [routes/Pos.tsx](frontend/src/routes/Pos.tsx)'s create-resep flow is the reference use).

### Time ranges (HARD RULE)
**Every date/time range filter is the shared `<DateRangeFilter>`** ([components/DateRangeFilter.tsx](frontend/src/components/DateRangeFilter.tsx)) — a **Grafana-style time-range picker**: a single `[🕐 Last 30 days ▾]` button opening a two-pane popover — **absolute** range on the left (From/To text inputs down to the second + an inline range calendar) and the **searchable quick-range list** on the right (Today · Yesterday · This/Last week · This/Last month · This/Last year · Year to date · Last 15m/1h/6h/12h/24h · Last 7/30/90 days · Last 6 months · Last 1 year). Don't hand-roll a preset `<EnumSelect>` + two `<DatePickerField>`s — that's what this replaced. (The Grafana shift-`◀ ▶` / zoom-out-`🔍−` buttons and their `shiftRange`/`zoomOutRange` model helpers were **removed on request** — don't reintroduce them without being asked.)
- **The model is [lib/dateRange.ts](frontend/src/lib/dateRange.ts), not the component**: `resolveRange(preset)` (quick range → bounds, re-resolved against *now* at pick time), `absoluteRange(from, to)`, `rangeBounds`, `rangeLabel`, `parseAbsolute` / `formatAbsolute` (`YYYY-MM-DD HH:mm:ss`, local time). Pages import the model from `lib/dateRange` and the component from `components/DateRangeFilter`.
- **Contract**: a `DateRange` always carries resolved `fromUnix` / `toUnix` (seconds), so a caller hands those straight to the RPC (`fromUnix: BigInt(range.fromUnix)`) and never branches on quick-vs-absolute. Day-aligned ranges are **`[from, to)`** — the end is the start of the next day, matching how the backend filters. Typing bounds or picking on the calendar yields `preset: "custom"`, pinned to those instants.
- **Usage**: `const [range, setRange] = useState<DateRange>(() => resolveRange("30d"))` + `<DateRangeFilter value={range} onChange={setRange} />`, and put `range.fromUnix|toUnix` in the `usePageState` reset key so changing the range returns to page 0. Live on `/orders`, `/analytics`, `/my-performance`, `/purchasing`, `/inventory/{batches,movements,transfers}`.
- **Which date? = the `fields` prop, not a second control.** A list with more than one filterable date (`/purchasing`: created vs received; `/inventory/batches`: received vs expiry — backed by the `date_field` request param) passes `fields={[{value,label}]}` + `field` + `onFieldChange`, and the picker renders a **which-date row at the top of the popover** (a Chakra `SegmentGroup` — an `<EnumSelect>` there would be a nested select popover fighting the outer one for outside-click) with an **"Any date" entry prepended**. Any date reports back as `field: ""` and is the filter's OFF state: the caller then sends `dateField: ""` **and no bounds** (`0`/`0n`), and the trigger reads "Any date" instead of a range. Selecting it closes the popover; re-opening on it shows a "pick a date first" hint in place of the panes. **Don't hand-roll the old shape** — a separate `<EnumSelect>` with an `"off"` sentinel next to a `{useRange && <DateRangeFilter/>}`; both pages that did were converted. Field labels are bare nouns (`Created`, not `By created date`) since they render as segments and the trigger already reads `Created · Last 30 days`. Omit `fields` entirely on a single-date surface — the row isn't rendered.
- **One calendar implementation**: the day/month/year grids live in `CalendarViews` ([components/DatePicker.tsx](frontend/src/components/DatePicker.tsx)), mounted both by the single-date `<DatePickerField>` popover and by this picker's inline range calendar. A new calendar surface reuses `CalendarViews` — it never re-implements the grids. The picker's popover is `lazyMount unmountOnExit` so the From/To draft re-seeds from the current range on every open (Chakra keeps closed popover content mounted otherwise).

### Shared-component gallery — `/components` (dev only)
**The curated catalog of shared components lives at `/components`** ([routes/dev/Components.tsx](frontend/src/routes/dev/Components.tsx)) — a dev-build-only page listing every reusable component with a **live preview**, its **props table**, a **copy-pasteable call site**, and the gotcha that bit us. It's grouped by *context* (Layout & page chrome · Forms & inputs · Selects & pickers · Overlays · Data display · Toolbar & filters · Feedback) with a sticky grouped rail; each group is its own route (`/components/forms`) and each component its own anchor (`/components/forms#money-input`), so links are shareable. Read it before writing new UI — it's how you find out a `MoneyInput` / `ConfirmDialog` / `SearchableSelect` already exists.
- **Three files**: `registry.ts` (the catalog: group → entries with summary/props/usage/notes), `demos.tsx` (one self-contained live demo per component — local state only, **no query hooks, no server calls**; fixture text is sample data, like SKUs), `Components.tsx` (page + grouped nav).
- **HARD RULE — a new shared component in `frontend/src/components/` ships with its registry entry in the same change** (and an entry gets updated when its props change). That's what keeps the gallery the source of truth for "what already exists" instead of drifting into a second, hand-rolled vocabulary. Page-local JSX does NOT belong here — only genuinely reusable pieces.
- **Dev-gated in two places**: the routes are registered in [main.tsx](frontend/src/main.tsx) behind `import.meta.env.DEV` (lazy chunk, so a production build never routes there) and the Sidebar entry carries the `devOnly` flag (same filter as `pharmacyOnly`). Chrome copy is translated under `dev.components.*` in [locales/{en,id}.json](frontend/src/locales/en.json).
- **`routes/dev/` holds two more files that serve Storybook**, not the gallery page: [storyDocs.ts](frontend/src/routes/dev/storyDocs.ts) (turns a registry entry into a Storybook docs description — summary + usage + a props table + gotchas) and [storyDecorators.tsx](frontend/src/routes/dev/storyDecorators.tsx) (`withBusinessMode` seeds the business-mode query key so a mode-aware component can be shown both ways with no backend; `Emitted` is the shared onChange readout). They live here rather than in `.storybook/` because they encode **app** knowledge (which query key holds what), not Storybook plumbing.

### Storybook — the isolated bench (`make storybook`)
Storybook 10 bench beside the `/components` gallery (`make storybook`, `make test-stories`); docs come from the gallery `registry.ts` via `storyDocs`; preview decorator mirrors main.tsx's providers. Full section (moved verbatim): [docs/storybook.md](docs/storybook.md).

#### Screen stories (`screens/{desktop,mobile}/…`) — the two versions of Justmart, on MSW fixtures
Every routed page as desktop + mobile screen stories on MSW fixtures (`screens/scenarios/<page>.tsx` + two thin files); `mockRpc`/`mockApi`, `withPageContext`, writeable in-memory shops (settings, restock, finance), shared fixtures in `routes/dev/`. Full section (moved verbatim): [docs/storybook.md](docs/storybook.md).

### Selects (HARD RULE)
**Prefer richer Chakra select widgets over `NativeSelect`.** The native `<select>` element renders with OS-default chrome which looks inconsistent against the rest of the Chakra UI. Two reusable wrappers live in `frontend/src/components/`:

- **`<SearchableSelect>`** (wraps Chakra `Combobox`) — use for dynamic or long lists: medicines, customers, suppliers, batches, anything that can grow past ~10 items or benefits from type-to-filter.
- **`<EnumSelect>`** (wraps Chakra `Select`) — use for short fixed-enum option sets: status filters, role pickers, payment source, date-range presets, branch switcher.

Both expose the same prop API: `value`, `onChange(value)`, `itemToString`, `itemToValue`, `placeholder`, `disabled`, `size`, `width`. Both wrap in `<Portal>` so popovers escape drawer/dialog stacking contexts.
- **A select that stands ALONE needs `ariaLabel` (`<EnumSelect>`).** Ark always writes an `aria-labelledby` pointing at a `Select.Label` the wrapper never renders, so it resolves to the empty string and — with no `aria-label` to fall through to — the control has **no accessible name at all**, announcing as a bare "combobox". One inside a `<Field.Root>` is already named by its `Field.Label` and must NOT pass it. **`<SearchableSelect>` takes `ariaLabel` too** (same prop, onto `Combobox.Input`): without one an async picker announces as a bare "combobox" whose only text is Ark's built-in "Toggle suggestions" — chrome, not a name. Wired today on `<RouteTabs>`' phone picker (`t("common.section")`) and on BOTH selects of a restock line, the unit `<EnumSelect>` and the pabrik picker — which is also what lets a spec target them by name rather than DOM position. `<CashierFilterSelect>` names itself "Cashier" (`filters.cashier`) unless given `ariaLabel`, so every cashier filter (Orders, analytics) has a name. **The other standalone call sites still carry the dangling reference** (`Pagination`'s page size, `DateRangeFilter`, `SettingsPrinting`, …) — a pre-existing gap, fixable one `ariaLabel` at a time.

**`NativeSelect` is allowed only as a documented exception** — when the option set is ≤3 hardcoded items AND a popover feels heavyweight (rare). Add an inline comment explaining the choice. Today the codebase has zero `NativeSelect` usages — keep it that way unless you have a strong, justified reason.

#### Dynamic data MUST search server-side (HARD RULE)
When the options for a `<SearchableSelect>` come from a queryable domain that can grow with user activity — medicines, customers, suppliers, batches, prescriptions, sales, POs, anything similar — the select **MUST use the `loadOptions` (async) mode**, backed by a `Search<Domain>` RPC on the backend. **Do NOT** preload the full list via `useXxxQuery()` and pass it as `items`. The wrapper debounces input by 250ms, fires `loadOptions(query)`, and renders the result with a stale-result guard. No keystroke-per-RPC fan-out, no client-side filter pass over a giant array, no page-mount payload bloat.

The only carve-out for `items` (preload) mode: **≤20 hardcoded options** — status enums, payment sources, role pickers, date-range presets, branch switcher. Those use `items` or `<EnumSelect>`.

**To add a new dynamic select**:
1. Confirm or add a `Search<Domain>(query: string, limit: int32) → []<Domain>` RPC on the backend (model after `Customers.SearchCustomers` in [service/customers.go](backend/internal/service/customers.go)).
2. Add a `search<Domain>(query: string)` adapter in `frontend/src/queries/<domain>.ts` (model after `searchCustomers` / `searchSuppliers` / `searchMedicines` / `searchBatches`).
3. Pass it as `loadOptions={search<Domain>}` to `<SearchableSelect>`.
4. In edit-mode drawers (drawer mounts with `value` pre-set), pass `selectedLabel={record.name}` so the trigger immediately shows the right label instead of the raw UUID. The wrapper internally caches labels of picked items so subsequent renders stay correct.

**Note on display maps**: list/table pages that currently use `useXxxQuery()` for a `customerNameById` / `medById` display map can keep that preload as a separate concern (it's for the **table cells**, not the select). Future work: denormalize the name into the parent record's response so the preload can go away. The hard rule is about the SELECT's option source, not about every page-level data fetch.

### Charts (HARD RULE)
**Never style a Recharts element per page.** Every chart is `<ChartCard>` (the frame) wrapping `<TrendChart>` (a trend over periods) or `<BarChart>` (a ranking of entities); all visual values come from [lib/chartTheme.ts](frontend/src/lib/chartTheme.ts).
- **[components/BarChart.tsx](frontend/src/components/BarChart.tsx)** — the one bar chart, for rows that are ENTITIES (products, cashiers, customers, accounts): a ranking is not a trend. `{ data, labelKey, series[], money, formatValue?, formatTick? }`. Bars run **sideways, in the order given** (the table's ranking, top to bottom), one band per row; size its card with `barChartHeight(rows, series)` so every row keeps the same band at any page size. A row's name is ONE line, cut by its MEASURED width to the room left of the tick ([lib/fitText.ts](frontend/src/lib/fitText.ts): `fitText` + a canvas `textMeasurer`), never by a character count — 18 capitals or digits (a product code) are a third wider than lowercase and ran off the chart's left edge. The whole name is the tick's SVG `<title>` (Recharts' own tick wraps at the axis width, into the next row's band). Shares TrendChart's `ChartTooltip`; same CHART_SERIES / at-most-4-series / no-second-axis rules. Used by the analytics report's Graph tab.
- **[components/ChartCard.tsx](frontend/src/components/ChartCard.tsx)** — title + description + `actions` slot + `isLoading` / `isEmpty` states, in the same card vocabulary as `DashboardTile` (`bg.subtle` + 1px border + radius `lg`). Don't hand-roll a `<Box>` around a `ResponsiveContainer`.
- **[components/TrendChart.tsx](frontend/src/components/TrendChart.tsx)** — the one line/area chart: `{ data, xKey, series[], money }`. `formatValue` / `formatTick` override the tooltip's exact value and the axis tick (the analytics report formats by stat type, e.g. a percentage). **One series → gradient-filled area; 2+ → plain lines + a legend** (translucent fills muddy each other). Tooltip is a Chakra `bg.panel` card, NOT Recharts' default (which stayed white in dark mode). **No second Y axis, ever** — two measures of different scale are two charts. **`allowDecimals={false}` for whole figures** (a count, units, Rupiah — the analytics report passes it for every stat type but a ratio, same prop on `<BarChart>`): the value axis never ticks at 0.5, and its tick count FITS the data ([lib/chartTicks.ts](frontend/src/lib/chartTicks.ts) `valueTickCount`: one tick per whole step, 2 to Recharts' default 5), so a maximum of 2 reads 0, 1, 2. With Recharts' fixed five ticks one refund drew on an axis stretched to 0–4, at a quarter of the chart's height.
- **[lib/chartTheme.ts](frontend/src/lib/chartTheme.ts)** — Recharts draws raw SVG and can't read Chakra props, so every colour is the CSS variable Chakra already emits for a **stock `defaultSystem` token** (`var(--chakra-colors-border)`, `…-fg-muted`, `…-bg-subtle`, `…-border-emphasized`). That's what makes charts flip with the `data-theme` attribute — no JS colour-mode branch, no custom theme, no hardcoded hex (the old charts had a literal `#3B82F6` and a white-in-dark-mode tooltip). Also exports `formatAxisTick` (compact money — "1,3 jt" / "1.3M", so the Y axis never truncates) and `formatChartValue` (exact, for tooltips). **Tick text goes through `tickText`** (`{ fill, fontSize, style: { fontSize } }`), never a bare `fontSize`: Recharts writes it as the SVG `font-size` ATTRIBUTE, and a presentation attribute loses to any CSS rule — Chakra's preflight sets `* { font-size: inherit }`, so every tick rendered at 16px (not `xs`), clipping Y-axis labels ("900 rb" → ")00 rb") and pushing bar-chart names off the left. `chartTokens.fontSize` is the number 12 (Chakra `xs`) so Recharts measures ticks right.
- **`CHART_SERIES` is a fixed 4-slot order** — blue, orange, teal, purple (Chakra's own `600` steps, identical in both modes). **Never cycle it and never reorder by rank**: colour belongs to the entity, so hiding a series must not repaint the others. A 5th series is not a generated hue — fold the tail into "Other" or split into small multiples. Pin `colorIndex` when a metric should keep one colour across pages (**revenue/terjual = slot 0**, the blue accent, on both the Dashboard trend and analytics Graph tab). The palette passed the dataviz validator against `bg.subtle` in light + dark (lightness band, chroma floor, CVD separation worst adjacent ΔE 13.8, normal-vision ΔE 28.8, ≥3:1 contrast); **re-run that validator before changing a step**.
- Axis/legend text wears **text tokens** (`fg.muted`), never a series colour; the grid runs along the value axis only (horizontal on TrendChart, vertical on BarChart) + dashed (it supports reading values, it isn't a mark).

### Tabs (HARD RULE)
**Never hand-roll a tab UI.** All tab strips in the app use Chakra v3's `Tabs` primitive (default `variant="line"`). Two choices depending on whether each tab is a route:

- **`<RouteTabs items={...}>`** ([components/RouteTabs.tsx](frontend/src/components/RouteTabs.tsx)) for **URL-driven** tabs — each tab is a sub-route under `<Outlet/>`. A **controlled** `Tabs.Root` (`value` from `useLocation()` via longest-prefix match) whose `onValueChange` calls react-router's `navigate(to)` — a client-side SPA route change, no full reload. Triggers are **plain `Tabs.Trigger` buttons, NOT `asChild` over `<NavLink>`**: the anchor form rendered an `<a href>` whose native navigation beat NavLink's SPA handler and reloaded the whole page on every tab click. The caller renders `<Outlet/>` separately below. Used by `/purchasing`, `/settings`. (Tradeoff: tabs are buttons, so no middle-click/open-in-new-tab; deep-linking still works since each tab has its own URL.) **Below `md` it is not a strip at all but an `<EnumSelect>` of the same items** — decided inside the component by `useTabsAsSelect()` ([lib/tabs.ts](frontend/src/lib/tabs.ts)), so no caller passes anything and every tabbed route gets it. A phone fits ~3 triggers: at 390px `/settings` rendered 573px of tabs into a 366px strip, two of six sat entirely off screen, a third was cut mid-word, and **nothing scrolled the ACTIVE trigger into view — so `/settings/backups` showed a strip with no tab selected at all**, above a panel the user never visibly chose. Touch scrollbars are invisible at rest, so there was not even a hint the rest existed; `/purchasing` (8 tabs) was worse. Picking one of a short fixed set is what the Selects HARD RULE already points at `<EnumSelect>` for: it cannot clip or hide an option and its trigger always names where you are. The switch is by **viewport, not container width** — the `Overflowing` story (a narrow box on a desktop) keeps the scrolling strip on purpose, since a mouse has a scrollbar to drag. `/inventory` no longer uses a tab strip — its sub-navigation moved to the sidebar's expandable **Inventaris** group (see Layout).
- **`Tabs.Root` directly** for **state-driven** tabs — one route, panels switch via internal Chakra state. Used by `/tax` (Issued invoices / NSFP pool) and the analytics report's Table | Graph (controlled by the report's `?v=`, since the whole report lives in the URL).

Do NOT reach for `NavLink` + manual `borderBottomWidth` styling for a tab strip. If a new tabbed surface lands and the tabs are routes → `<RouteTabs>`. If they're not routes → `Tabs.Root`. Sidebar's left-rail nav is not a tab and is exempt (it uses `borderLeftWidth` accent, different semantics).

### Pagination (HARD RULE)
**Every list page is server-paginated** — never load a whole table client-side. The pieces:
- **Exception: no-total mode, the analytics report only** (its `MetricSearch` reads limit + 1 and never counts): `<Pagination hasNext rowCount maxPageSize>` instead of `total` → "Showing 26–50" (`common.pagination.showingNoTotal`), Next and (phone) Load more while `hasNext`; Load more grows the page up to `maxPageSize` (200 for the report), then steps a page instead. Every other list passes `total`.
- **`<Pagination>`** ([components/Pagination.tsx](frontend/src/components/Pagination.tsx)) — "Showing X–Y of N" + Prev/Next + a page-size `<EnumSelect>`. Render it under any paginated table. Page is **0-based**.
- **On a phone it is "Load more", not a pager** (switched by CSS breakpoint, below `md`). Load more keeps `offset` 0 and **grows `pageSize` by `LOAD_MORE_STEP`** (25, capped at `ALL_LIMIT`) through the page's own `onPageSizeChange` — so every list gets it with no per-page code, since every hook already takes `page` + `pageSize`. Pass **`loading={q.isPlaceholderData}`** so the button spins while the bigger page arrives. The "Showing" line renders ONCE for both forms (only the controls switch) — two copies would double every `getByText(/Showing/)` match.
- **Every paginated List hook sets `placeholderData: keepPageData(queryKey)`** ([lib/pagination.ts](frontend/src/lib/pagination.ts)). Growing `pageSize` changes the query key, so without it the list blanks behind the page spinner on every Load-more tap (and desktop Prev/Next flashes the spinner). It keeps the previous rows **only when the key changed in paging alone** (`page`/`pageSize`/`limit`/`offset` props or top-level numbers) — a new filter or a different parent id still starts empty, so a list never shows another list's rows. **A new List hook adds this line.**
- **`usePageState(resetKey)`** ([lib/pagination.ts](frontend/src/lib/pagination.ts)) — owns `{ page, setPage, pageSize, setPageSize }`; pass a string built from the active filters as `resetKey` so the page snaps back to 0 whenever a filter changes. `DEFAULT_PAGE_SIZE = 25`.
- **List query hooks return `{ rows, total }`** (plus the React Query state), not a bare array. The hook sends `limit: pageSize, offset: page * pageSize`. Pages read `q.rows` / `q.total`, never `q.data`.
- **Referenced-name display maps use resolve-by-IDs, NOT a whole-list preload** — see the "Referenced names" HARD RULE below. `useAll<Domain>Query()` / `ALL_LIMIT` (= 1000) is reserved for the few surfaces that genuinely need the whole list in memory: the **POS medicine search/scan + stock aggregation**, the **Rx picker**, the **Transfers From/To selectors** (via `useAllWarehousesQuery` — warehouses are a small bounded set, so a single ALL_LIMIT call is cheaper than driving a server-side search for a 3-row picker), and the handful of `items`-mode preload selects. It does NOT apply to the dynamic `<SearchableSelect>` option source (that uses `loadOptions` + a `Search<Domain>` RPC), and it no longer applies to table/detail/filter name-maps (those resolve by IDs). `normPage` clamps any limit to 1000 so a genuine `ALL_LIMIT` preload returns the full list (it previously reset >200 to 25, silently truncating to the first page). Beyond 1000 rows even those surfaces need denormalization.

### Summary / stat rows (HARD RULE)
**A list page's summary figures come from a dedicated `Get<Domain>Summary` RPC that honors the SAME filters as the list — never a client-side sum of the page.** A page sum silently changes meaning as the user pages, and "total" that only totals 25 rows is worse than no total. Live on `/orders` (`GetSalesSummary`), `/products` (`GetProductsSummary`), `/purchasing` (`GetPurchaseOrdersSummary`), `/inventory/suppliers` (`GetSuppliersSummary`).
- **Filter parity is the whole point, so the predicate is shared, not copy-pasted.** `applySaleFilters` ([service/sales.go](backend/internal/service/sales.go)), `productFilters` ([service/product/helpers.go](backend/internal/service/product/helpers.go)) and `supplierFilters` ([service/supplier/helpers.go](backend/internal/service/supplier/helpers.go)) are used by BOTH the `List*` and the `Get*Summary` handler. A co-located test asserts the two describe the same set — see `TestGetProductsSummary_HonorsListFilters` / `TestGetSuppliersSummary_HonorsListFilters`.
- **A pure count is still a summary RPC, not the list's `total`.** `GetSuppliersSummary` returns only `total_suppliers`, which today equals what `ListSuppliers` already reports — reaching for the list response instead would work right up until the row gains a second figure the list can't compute, at which point the tile row is rebuilt on the correct footing anyway.
- **Scoping mirrors the per-row columns exactly** or the tiles contradict the table under them: ready stock is the caller's active warehouse; `on_order` stays company-wide (the documented `purchase_order_items`-has-no-warehouse carve-out). Valuation rates go through the same helper the write path uses (`common.NetUnitCost`), so "ongoing" value lands where "ready" value will.
- **A summary carries the same roles as the list it summarizes.** `GetProductsSummary` was OWNER+PHARMACIST while `ListProducts` was open to all four, on the grounds that valuations are cost; since cost is now readable by every role (see the cost-visibility rule under Auth model) it matches its list. `GetMyPerformance` still omits COGS — that is a different concern (a cashier's own performance view), not a cost-secrecy one.
- **Frontend**: **`<SummaryTile>`** ([components/SummaryTile.tsx](frontend/src/components/SummaryTile.tsx)) in a `SimpleGrid columns={{ base: 1, sm: 2, lg: 4 }}`, placed **directly under `<PageHeader>` and ABOVE the tabs** — it summarizes the whole page, so it sits outside any one tab's split. **One figure per tile**: a count and its valuation are two cells side by side, not a value with a subtitle, so they stay comparable. The summary hook drops paging from its query key (paging must not refetch it).
- **Every stat surface is Chakra's `Stat`** (`Stat.Root`/`Stat.Label`/`Stat.ValueText`), never hand-styled `<Text>` stacks — a metric is a `<dl>/<dt>/<dd>`. Card chrome, tone colors and router links stay ours (`Stat` ships no container). Applies to `<SummaryTile>`, `<DashboardTile>`, `RestockSummary`, and the ProductDetail stock tiles.
- **A tile's value is printed WHOLE on one line and shrinks to fit: never cut, never wrapped mid-figure, never compacted.** `<SummaryTile>` runs `useFitFontSize` ([lib/fitFontSize.ts](frontend/src/lib/fitFontSize.ts)): the figure, minus sign and currency included, is one `nowrap` line, and when it is wider than its value box (the `<dd>`, i.e. the tile's content box inside the padding) the `<dd>`'s font steps down to the largest tenth of a pixel that fits, never below the label's 12px; it refits when the value or the tile's width changes. So a desktop value that only ran into the padding shrinks too (tester t_c7578b21: at 1024px, 31 analytics tiles shrink to 17.3-19.9px, though only one had crossed the tile's border before). Only a figure too wide even at 12px gets `data-overflow`, which puts its currency on a line of its own (the number still whole). The `<dd>`'s `title` is the whole figure. A figure that fits keeps the full `xl` size, and the recipe's fixed `xl` line height keeps a shrunk tile as tall as its neighbours. Why: two analytics headline tiles a row on a phone (owner, 2026-12-11) leave ~145px for a value at 390px and ~130px at 360px; `Intl` joins the currency and the number with U+00A0, so `IDR 14,537,036,892` could only run out of its tile (and the page scrolled sideways at 13 digits), and a negative broke after its `-` and read as positive. Compact notation (`Rp 14,5 M`) and fewer tiles a row would be owner calls, not fixes. Two traps: measure with `white-space: nowrap`, never a `<wbr>` (Chromium breaks at a `<wbr>` even inside `nowrap`, so a figure measured as fitting printed on two lines), and set the size on the `<dd>` itself, not an inner span, so the recipe's em letter-spacing scales with it. `<DashboardTile>` does not fit its value (its tiles sit one a row on a phone).
- **Render counts with `formatCount`, NOT `formatThousands`** ([lib/format.ts](frontend/src/lib/format.ts)). `formatThousands` is the **input** formatter: it returns `""` at zero so a `<MoneyInput>` shows its grey `0` placeholder instead of a literal `0` you must delete first. On a read-only tile that renders a **blank cell where it means zero**, which reads as "failed to load" — and zero is a common real state (empty date range, archived tab, fresh install). `formatCount` is the display counterpart: same grouping, `0` renders as `"0"`. (Leading-zero protection is separate and lives in `parseThousands`, which strips `^0+` on the way in.)

### Referenced names = resolve by IDs (HARD RULE)
To display a referenced entity's **name** from an ID (supplier/medicine/customer/batch on a list, detail, or filter), resolve the IDs the current page is showing via a batch **`Resolve<Domain>(ids)`** RPC and render `map.get(id)?.name ?? "—"`. The four resolve hooks live in [queries/refs.ts](frontend/src/queries/refs.ts): `useMedicineRefs` · `useSupplierRefs` · `useCustomerRefs` · `useBatchRefs`, each returning a `Map<id, Ref>` (deduped + sorted ids, `enabled` only when non-empty, `staleTime: 60_000`). Backend: one `Resolve<Domain>(ids) → []<Domain>Ref` RPC per domain (`WHERE id IN (ids)`, capped at 500 ids via `dedupeIDs` in [service/pagination.go](backend/internal/service/pagination.go), no enrich, role guards mirroring that domain's `List*`/`Search*`) — model after `ResolveCustomers` in [service/customers.go](backend/internal/service/customers.go). Refs are minimal: `MedicineRef{id,name,sku}`, `SupplierRef{id,code,name}`, `CustomerRef{id,name}`, `BatchRef{id,batch_number,medicine_id,medicine_name}`.
- **Never preload the whole catalog (`useAll*Query`) just to build a name map**, and **never render a raw ID** as a fallback — use `"—"` (a neutral placeholder) while resolving or when a name is genuinely missing.
- **Carve-outs (not gaps):** per-response denormalization the server already does stays (Transfers' warehouse names, Order/Sale-list `customer_name` + `medicine_name`, the PO list's item `medicine_name`/`medicine_sku`). And **POS keeps `useAllMedicinesQuery`** — it's a search/scan surface + client-side stock aggregation, not a name map. When a surface needs a domain *flag* the minimal ref doesn't carry (e.g. the Rx drawer's `prescription_required`), it may keep its preload; promote the flag onto the ref only if it becomes a genuine name-map need.
- **To wire a new referenced name:** (1) confirm/add `Resolve<Domain>` on the backend; (2) add a `use<Domain>Refs` hook in [queries/refs.ts](frontend/src/queries/refs.ts); (3) collect the page's IDs (`rows.map(r => r.fooId)`, plus the active filter id for a `<SearchableSelect>` `selectedLabel`) and render `refs.get(id)?.name ?? "—"`.

### Breadcrumbs = one URL-derived trail in the TopBar (HARD RULE)
**The crumb trail lives once, in the TopBar left slot ([components/Breadcrumbs.tsx](frontend/src/components/Breadcrumbs.tsx)), and is derived from the URL. A page never renders or passes crumbs** — `<PageHeader>` has no `breadcrumbs` prop. (It used to: 21 pages hand-authored the trail, 14 of them just reprinting the page title one line above itself, the tab-parents reprinting the active tab a third time, and none of it tied to the router or the sidebar.)
- **The registry is [lib/breadcrumbs.ts](frontend/src/lib/breadcrumbs.ts)** — one `ROUTES` entry per route, each with a `labelKey` and a `parent`. It **mirrors the sidebar**, so the trail reads like the nav the user clicked through. `useBreadcrumbs()` matches the pathname (most-literal-segments wins, so `/purchasing/new` beats `/purchasing/:id`) and walks the `parent` chain.
- **A `@`-prefixed path is a virtual crumb** — a sidebar group with no page of its own (`@inventory` → "Inventaris", `@order` → "Order"). It never matches a URL and renders unlinked. The leaf renders as `Breadcrumb.CurrentLink` (not a link — you're already there); only static ancestors are links.
- **A detail page supplies its leaf label with `useCrumbLabel(entity?.name)`** (call it right after the query hook, before any early return — it's a hook). Pass `undefined` while loading: the crumb is **omitted**, never a raw UUID and never a "—" flash. It clears on unmount so a stale name can't leak onto the next page.
- **Tabs and status filters are not locations.** `/settings/:tab` earns a crumb (a distinct page); `/analytics` is one page whose report lives in its query string, and its old `/analytics/<page>` paths are redirects, so nothing below it registers a crumb; the `/purchasing/{all,draft,sent,…}` status tabs deliberately fall through to the dynamic `:id` entry and register nothing, so switching a filter doesn't move the trail.
- **A new route ships with its `ROUTES` entry** in the same change — that's what keeps the trail from drifting out of the router again. The catalog noun is mode-aware via `pharmacyLabelKey` (Produk → Obat).

### Detail pages (HARD RULE)
**Every detail / single-record page (a `:id` route showing one entity) MUST render `<BackButton>`** ([components/BackButton.tsx](frontend/src/components/BackButton.tsx)) at the top of its content, with `to` pointing at its parent list (e.g. `/products`, `/purchasing`, `/inventory/stocktake`). It's a ghost "← Back" button that navigates client-side (`navigate(to)`, or `navigate(-1)` when `to` is omitted) — no full reload. Don't hand-roll back links; the TopBar breadcrumb is complementary (it says where you are), not a substitute (it isn't in the page's reading flow). Every detail page also calls `useCrumbLabel(...)` — see the Breadcrumbs rule. Today's detail pages: `ProductDetail`, `SupplierDetail`, `ManufacturerDetail`, `WarehouseDetail`, `PurchaseOrderDetail`, `StocktakeDetail`, `OrderDetail`.

### Visual identity & theme
- **Chakra `defaultSystem` only.** No custom system, no custom palette, no custom semantic tokens, no custom font. Brand accent uses the default `blue` palette via `colorPalette="blue"` on interactive components. Surface/text tokens (`bg`, `bg.subtle`, `bg.muted`, `fg`, `fg.muted`, `border`, `border.muted`) come straight from `defaultSystem` and flip light/dark automatically.
- **Typography**: default system font stack from Chakra `defaultSystem`. No Google Fonts.
- **Icons**: Lucide (`lucide-react`). Tree-shakable. Domain mapping (Pill = Medicines, Truck = Suppliers, Boxes = Batches, ArrowLeftRight = Movements, BarChart3 = Analytics, ShoppingCart = POS, Users = Users, LayoutDashboard = Dashboard).
- **Layout (AppShell, phone app frame, BottomNav, MobileNavDrawer), the product-form split, dark mode, Zustand client state**: moved verbatim to [docs/frontend-ui.md](docs/frontend-ui.md).
- **Pages start with `<PageHeader>`**: title → optional `titleBadge` / description → right-aligned actions → hairline divider. Non-sticky. **It has no `breadcrumbs` prop** — see the Breadcrumbs rule below.
- **Create/Edit uses `<EntityDrawer>`** (slide-over from right). Modal-confirm reserved for destructive actions (future).
- **Data fetching = TanStack Query**: each domain has `src/queries/<domain>.ts` exporting `useXxxQuery` and `useXxxMutation` hooks that wrap the Connect client from [lib/clients.ts](frontend/src/lib/clients.ts). Query keys are tuples (`["medicines", "list", { includeInactive }]`). Mutations call `invalidateQueries` on the relevant list keys. Defaults: `staleTime: 30_000`, `refetchOnWindowFocus: false`, `retry: 1`. Don't fetch with raw `useEffect` + `setState`.
- **Forms = React Hook Form + Zod**: schema-first. Each form file declares a `z.object({...})`, derives `type FormValues = z.infer<typeof Schema>`, uses `useForm({ resolver: zodResolver(Schema) })`, and renders fields via the shared `<FormField>` component (wraps Chakra `Field.Root` + RHF `Controller`). No manual `setError`/`setBusy` boilerplate.
- **Money inputs = `<MoneyInput>`** ([components/MoneyInput.tsx](frontend/src/components/MoneyInput.tsx)), NOT a raw `<Input type="number">`. It's a controlled integer-money input: shows the value with the active locale's thousands separator (id → `200.000`), renders **empty with a `"0"` placeholder when the value is 0** (so typing never produces a leading zero like `09000`), and emits the **unformatted digit string** via `onChange` (`""` for empty/zero) so `z.coerce.bigint()`/`Number(raw || 0)` consumers parse cleanly. In a `<FormField>`, pass the **`money`** prop (drop `type="number"`); for a standalone field use `<MoneyInput value onChange>` directly. Grouping/parsing live in `formatThousands`/`parseThousands` ([lib/format.ts](frontend/src/lib/format.ts)). Quantity inputs stay plain `type="number"`.
- **Toasts**: import `toast` from [lib/toaster.tsx](frontend/src/lib/toaster.tsx). Methods: `toast.success`, `toast.info`, `toast.error`, `toast.fromError(err)`. **The global `QueryCache` + `MutationCache` route every unhandled error to a toast automatically.** Use `meta: { silentError: true }` on a query/mutation to opt out (e.g., Login surfaces a specific error message instead).
- **i18n hard rule**: **no hard-coded user-visible strings in components.** All UI copy lives in `src/locales/{en,id}.json`. Use `const { t } = useTranslation(); t("key.path")`. SKUs, IDs, and backend error codes are exempt. Date/money formatting goes through `src/lib/format.ts` (`formatMoney`, `formatDate`, `formatDateTime`, `formatUnix`) so it follows the active locale. **Catalog-noun rule**: any string naming the catalog item must reference the mode-aware glossary via i18next nesting — `$t(glossary.product)` / `$t(glossary.products)` (lowercase) or `$t(glossary.productCap)` / `$t(glossary.productsCap)` (capitalized) — never a literal "Product"/"Produk" (it resolves to "Obat"/Medicine in pharmacy mode). See "Catalog-noun terminology swap" under Business mode.
- **Route protection**: `<ProtectedRoute>` accepts `requiredRole?: Role` or `requiredRoles?: Role[]`. UI gating only; backend `auth.NewInterceptor` is the real enforcement.

## Auth model
- **Roles**: protobuf enum `auth_iface.v1.Role` — `ROLE_OWNER` (1), `ROLE_PHARMACIST` (2, manager tier), `ROLE_CASHIER` (3), `ROLE_APOTEKER` (4), `ROLE_WAITER` (5, UI Pelayan, restaurant only), `ROLE_KITCHEN` (6, UI Dapur, restaurant only; R1, migration 00075). The DB stores the stripped string `"OWNER"|"PHARMACIST"|"CASHIER"|"APOTEKER"` in `users.role` (see `roleEnumToString` in [backend/internal/auth/policy.go](backend/internal/auth/policy.go) and `roleFromProto`/`roleToProto` in [backend/internal/service/user/helpers.go](backend/internal/service/user/helpers.go)). Keeps rows human-readable in psql. **`users.role` CHECK constraint** lists all four values (sqlite consolidated init + postgres `00035_user_role_apoteker.sql` — mirror both).
- **APOTEKER role (pharmacy mode)**: the dedicated, licensed-pharmacist role for pharmacy/apotek mode — distinct from PHARMACIST (the manager tier that sees analytics / inventory / purchasing). **Backend grant baseline = CASHIER-level**: every proto `allowed_roles` that lists `ROLE_CASHIER` also lists `ROLE_APOTEKER`, so APOTEKER gets POS / customers / orders / prescription list+get + attach/detach. What makes it *distinct* from CASHIER is **prescription authority** — APOTEKER is (Phase 3+) granted the Rx Create/Update/Void RPCs. APOTEKER does NOT get manager surfaces (analytics, inventory mgmt, purchasing, low-stock bell) — those stay OWNER+PHARMACIST. Frontend nav mirrors this: APOTEKER sees the same items as CASHIER plus (Phase 3) Prescriptions; the TopBar low-stock bell is gated explicitly to OWNER+PHARMACIST (was `!== CASHIER`, which would have leaked to APOTEKER).
- **Role↔mode segregation (roles must not mix across modes)**: **APOTEKER is pharmacy-only**; OWNER / PHARMACIST / CASHIER are valid in both modes. The single source of truth is the **`rolesByMode` map in [backend/internal/service/user/roles.go](backend/internal/service/user/roles.go)** (pharmacy = all four; retail / UNSPECIFIED = the three shared roles). `(*UserService).validateRoleForMode(ctx, roleStr)` reads the mode via `common.GetBussinessType` (UNSPECIFIED → retail) and returns `FailedPrecondition` for an out-of-mode role. It gates the **only two user-controllable role writers** — `CreateUser` + `UpdateUserRole` (call sites right after `roleFromProto`); `bootstrap.go` writes OWNER only (always valid, ungated). A mode switch does **not** auto-downgrade existing users — an existing APOTEKER stays listed/functional in retail; only new assignment is blocked. Frontend mirror: [routes/Users.tsx](frontend/src/routes/Users.tsx) `useRoleOptions(include?)` hides APOTEKER unless `useBusinessMode().isPharmacy` (the `include` param keeps a row's current out-of-mode role visible instead of blank). The **PHARMACIST manager role is displayed as "Admin"** in both modes — i18n relabel only (`dashboard.roles.pharmacist` in [locales/{en,id}.json](frontend/src/locales/en.json)), NOT an enum/DB/role-guard rename (the `users.role` string + all proto `allowed_roles` stay `PHARMACIST`, like the product→obat glossary approach). Tests: `user/{create_user,update_user_role,list_users}_test.go` (reject/allow per mode + existing-APOTEKER-visible-in-retail).
- **Cost is READABLE by every role; the catalog is WRITABLE only by managers (HARD RULE)**. Purchase cost — what the shop **paid** (`cost_price`, `last_restock_price`, `reference_cost`, `stock_valuation`, `on_order_valuation`) and **who it paid** (supplier id / PO ref) — used to be manager-only; **that boundary was removed by owner decision (2026-09-09)**. A cashier restocking a shelf or answering "why did this go up" needs the same figures the manager sees, and splitting the page into two truths cost more than the secrecy was worth. Two predicates now, and keeping them distinct is the rule:
  - **`common.CanSeeCost(role)`** ([service/common/roles.go](backend/internal/service/common/roles.go)) — true for all four roles. It is still a function, not an inlined `true`, because the **redactors that call it stay wired in**: `product.redactCost` ([service/product/redact.go](backend/internal/service/product/redact.go), in `ListProducts` + `GetProduct`) and `batch.redactCost` ([service/batch/redact.go](backend/internal/service/batch/redact.go), in `ListBatches` + `GetBatch` + `SearchBatches`) still run as the LAST step after every enrich. So **narrowing this one predicate re-hides every cost field wire-side with no other change**, and a new cost-bearing field still means one new line in the redactor. Frontend mirror: `canSeeCost(role)` ([lib/roles.ts](frontend/src/lib/roles.ts)) — change one, change both.
  - **`canManageProducts(role)`** ([lib/roles.ts](frontend/src/lib/roles.ts)) — OWNER + PHARMACIST, the catalog **write** gate. This exists because `canSeeCost` used to do double duty: one boolean hid the cost figures *and* the buttons, so widening cost alone would have handed cashiers Add/Edit/Archive controls whose RPCs still reject them. There is no backend twin — writes are already expressed in proto `allowed_roles`, which is where they belong.
  - **Reads widened alongside it** (proto `allowed_roles` now list all four): `GetProductsSummary` · `ListProductUnitPrices` · `ListProductRestockLogs` · `ListProductDiscounts` · `ListProductPriceTiers` · `ListProductTierPrices` · `ListMovements` · `SupplierService.ResolveSuppliers`. That last one is the **only** supplier RPC open to the till — it returns code+name for ids the caller already holds, so a browsable `ListSuppliers`/`SearchSuppliers` stays manager-only. Every write RPC is untouched (`Create/Update/Archive/ImportProducts`, `UploadProductImage`, the tier + discount mutations, `RecordMovement`, all of purchasing).
  - **Tests**: [auth/catalog_policy_test.go](backend/internal/auth/catalog_policy_test.go) pins both halves against `auth.BuildPolicy()` (every listed read admits all four roles; every listed write admits neither till role) plus `CanSeeCost`'s role set; `product/redact_test.go` + `batch/redact_test.go` assert the till receives the same figures the manager does. Engine-agnostic.
- **Login**: `AuthService.Login` returns an **access JWT** (HS256, signed with `cfg.Auth.JWTSecret`, default TTL `1h`) and an **opaque refresh token** (random 256-bit hex string). The client stores access in `localStorage["justmart_access_token"]` and refresh in `localStorage["justmart_refresh_token"]`. The access token is sent in `Authorization: Bearer <jwt>` on every request.
- **Refresh tokens**: random 256-bit opaque strings, stored **hashed** (SHA-256) in the `refresh_tokens` table. Every `AuthService.Refresh` call rotates: the presented token is marked `revoked_at = now()` and a new child token is issued with the same `family_id` and `parent_id` linking back. If a **revoked-but-not-expired** token is ever replayed, **the entire family is revoked** — visible signal of theft; the legitimate user gets logged out and re-prompts. `AuthService.Logout` revokes the family proactively. Default refresh TTL: `30d` (`auth.refresh_token_ttl` in `config.yaml`).
- **Sessions (Profil ▸ Keamanan, F8)**: `GetMySessions` / `LogoutOtherSessions`; moved verbatim to [docs/frontend-v2-features.md](docs/frontend-v2-features.md).
- **Frontend silent refresh**: `lib/transport.ts` has an interceptor that, on `Unauthenticated` from any RPC, calls `AuthService.Refresh` once (singleton in-flight promise so concurrent requests don't double-refresh), swaps both tokens in localStorage, and retries the original request. `AuthService.Refresh` itself is exempt to avoid infinite recursion.
- **Policy is declared in proto, not Go.** Each rpc carries one of:
  - `option (auth_iface.v1.public) = true;` — no auth (Login, Ping)
  - `option (auth_iface.v1.allowed_roles) = ROLE_xxx;` (repeated for multi-role) — authn + role-in-set
  - *no option* — authn only (e.g. `Me`, `ChangePassword`)
- **`auth.BuildPolicy()`** ([policy.go](backend/internal/auth/policy.go)) walks `protoregistry.GlobalFiles` at boot and produces `map[procedure]Policy`. Called once in `main.go` and passed to the interceptor.
- **`auth.NewInterceptor`** ([interceptor.go](backend/internal/auth/interceptor.go)) is the **single auth gate**. It (a) skips public procedures, (b) parses the JWT, (c) enforces `AllowedRoles`, (d) injects `auth.Principal{UserID, Role}` into the request context.
- **Handlers must NOT call role-check helpers.** They use `auth.MustPrincipal(ctx)` only for row-level decisions (e.g. `ChangePassword` self-vs-other). Adding a role check inside a handler is a code smell — the policy belongs in the proto.
- **Default policy**: a new RPC with no annotation is authenticated-only. To open it up you must explicitly mark `public = true`. Safe failure mode for forgotten annotations.
- **Bootstrap owner**: on every boot, `Users.EnsureBootstrapOwner` upserts the user described by `cfg.Bootstrap.owner_email/owner_password`. Empty email → skip. Changing the password in `config.yaml` rotates it on next restart.
- **Default-warehouse auto-grant**: both `EnsureBootstrapOwner` and `CreateUser` call `grantDefaultWarehouse(tx, userID)` ([service/users.go](backend/internal/service/users.go)) after the user lands — idempotent insert of a `user_warehouses` membership for the global default warehouse, with `is_default = true` only when the user has no other default. Closes the gap where migration 00019's at-migration-time grant produced **zero rows** on a fresh DB (no users to grant to yet), leaving the bootstrap owner with no access to MAIN.
- **Frontend tokens**: stored in `localStorage["justmart_access_token"]` and `localStorage["justmart_refresh_token"]`. Only `AuthProvider` ([lib/auth.tsx](frontend/src/lib/auth.tsx)) and the transport interceptor ([lib/transport.ts](frontend/src/lib/transport.ts)) touch them; everything else uses `useAuth()`. `logout()` is async — calls `AuthService.Logout` first (best-effort), then clears both keys.
- **Route protection**: `<ProtectedRoute>` (with optional `requiredRole`) wraps router children. UI gating only — the backend `auth.NewInterceptor` is the real enforcement.

## Business type + app title (config-driven) — business packs (pharmacy / retail; restaurant reserved)
The app ships as one binary that runs as ONE **business type**, set **only in config.yaml** (`business: { type: pharmacy | retail }`, env `JUSTMART_BUSINESS_TYPE` overrides; San 2026-12-15: "Remove in setting, just in config file"). There is **no switch in Pengaturan, not even a read-only row**. `settings_iface.v1.BussinessType`: `UNSPECIFIED` (0, behaves as retail), `PHARMACY_SHOP` (1), `RETAIL` (2), `RESTAURANT` (3, reserved for the restaurant pack). The OWNER still sets the **app title** in Pengaturan ▸ Umum. (An earlier build gated the mode behind a signed **license token** — `cmd/license`, `internal/license`, `backend/security`, `config.license` / `JUSTMART_LICENSE`, `SettingsService.ApplyLicense` / `GetLicenseInfo`. **That whole system was removed**; do not reintroduce it. **Not to be confused with the getresolved licence guard** — that licenses the *install* ([internal/licensegate](backend/internal/licensegate/licensegate.go), `-tags license` only) and cannot gate the business type.)
- **Boot = [internal/business](backend/internal/business/business.go) `Resolve`** (Wire `provideBusiness`, right after `provideDB`): `config.Load` normalises `business.type` (unknown word = config error). Set → used as is. **Missing → one-time migration**: the type the old Pengaturan switch stored (`app_settings.business_type`, read ONLY here via `common.LegacyStoredBusinessType`; none = retail) is written into the config file by [configfile.go](backend/internal/business/configfile.go) `WriteConfigType` — a TEXT edit (comments, blank lines, key order and CRLF kept; appends a commented block, or inserts `type:` under an existing `business:`; refuses a flow-style `business: {…}`; temp file + rename). Unwritable file (Docker/Fly bake it read-only, `cfg.SourcePath == ""`) → a `slog.Warn` naming the fix and the stored type is used (it tries again next boot). The DB row is never deleted (no destructive migration). `restaurant` starts like the other two since R1 (the P0-era `ErrRestaurantNotAvailable` is gone).
- **One accessor**: `Resolve` calls `common.BindBusinessType(db, code)`; `common.GetBussinessType` / `IsPharmacyMode` read that binding (keyed by the gorm `ConnPool`, so parallel unit tests and several e2e shops in one process stay apart), never the DB. `common.SetBussinessType` now only binds (tests); `StoreLegacyBusinessType` stages an old DB in tests.
- **`UpdateSettings` cannot change the type**: `business_type` must be UNSPECIFIED or the shop's current type (an older client echoing what it read); anything else → `settings.business_type_in_config` (FailedPrecondition). The old `frontend/` General form dropped its mode `<EnumSelect>`. Readers unchanged: `GetSettings` (OWNER+PHARMACIST), `GetBussinessSettings` (every role), **`GetBranding`** (PUBLIC — frontend_v2 reads it before sign-in to pick the pack).
- **API gate = ONE table** ([business/gate.go](backend/internal/business/gate.go)): `packServices` / `packMethods` map a service (or a single method, which wins) to the packs that may call it; **anything unlisted is core** (a new core service needs no edit). Today: `PrescriptionService` + `SaleService/{Attach,Detach}Prescription` = pharmacy. `business.NewGate` is a unary interceptor after the auth interceptor; a refused call = `CodeUnimplemented` + token `business.not_in_pack`. A pack's own services (restaurant: Table/Kitchen/Modifier) are added here when it ships. Tests PACK-4, PACK-12.
- **Role aliases**: `business.RoleAliases(t)` → `auth.WithRoleAliases`: outside a pharmacy a user still stored as `APOTEKER` (left from a type change) is checked AND put in the Principal as `CASHIER`. `user/roles.go` `rolesByMode` stays the one assignable-roles map (Apoteker refused in retail). Tests PACK-5.
- **frontend_v2 = core + ONE pack** (see "Business packs (frontend_v2)" below). The old `frontend/` keeps its `useBusinessMode()` reads (from GetBranding), now config-driven.
- **Tests**: `internal/business/business_test.go` (PACK-1..5: migration incl. CRLF/comments, fresh install, unwritable/read-only file, restaurant starts, gate table, aliases), `auth/role_alias_test.go`, `settings/update_settings_test.go` (PACK-6). e2e: `NewShop(t, V2(), Business("pharmacy"|"retail"))` (default retail) writes `business.type` into the shop's config; PACK-9..14 in [v2_pack_test.go](backend/e2e/browser/v2_pack_test.go). Rows: [docs/acceptances/app/business-packs.md](docs/acceptances/app/business-packs.md). Ops: DEPLOYMENT.md "Business type (pharmacy / retail)".
- **What changes in pharmacy**: brand icon (Pill vs Store) + `app.pharmacyName` default title, the catalog is "Obat", **Resep** pages/menu, the product form's "Requires prescription", the POS Rx gate, the dashboards' Rx tiles, expired lots held back at the till, the Apoteker role. The **backend Rx enforcement is itself type-gated** (`assertRxCovers`, below) so a retail POS is never blocked. Analytics is untouched by the type.
- **"Wajib scan resep" (`app_settings.require_prescription`), frontend_v2 Pengaturan (F8), Profil saya (F8), F8 menu**: moved verbatim to [docs/frontend-v2-features.md](docs/frontend-v2-features.md).

## Business packs (frontend_v2)
San's direction 2026-12-15 (card P0): Justmart supports pharmacy, retail and (later) restaurant, each a **pack**; the app is `src/core` + EXACTLY ONE `src/business/<type>`, never mixed.
- **Layout**: `frontend_v2/src/core/` (app shell, router, menu, guards, every shared page, lib, queries, locales, `pack/` = the contract) · `src/business/pharmacy/` (`pharmacyPack.ts`, `routes.tsx`, `menu.ts`, `prescriptions/` = Resep incl. its texts) · `src/business/retail/` · `src/business/restaurant/README.md` (placeholder, NO code, so no chunk) · `src/packs.ts` (the app root's loader table: the one place that names every pack) · `src/main.tsx`.
- **Contract** = `Pack` in [core/pack/types.ts](frontend_v2/src/core/pack/types.ts): `type`, `pages` (merged over core's PAGES; same key = replace, e.g. products → "Obat"), `routes` (shell routes per page key), `workRoutes` (full-screen beside the Shell: `/pos`; core keeps the shared Kasir both packs mount — a restaurant pack mounts its own), `menuLayout`, `locales` (namespace `pack.<type>.*`), `glossary`, `roles` (`assignable`, semantic `groups` staff/managers/till, `aliases`), `brand` (icon, favicon, default name key), `features` (`prescriptions`, `expiredLotsUnsellable` — what core screens ask instead of the type), and optional slots `settingsSections` (Pengaturan is a registry: pack sections append to a group, open at `?section=<id>`), `dashboardSections` (rendered under the dashboard), plus `bellProviders` / `productFormSections` / `productDetailTabs` / `orderDetailSections` (declared; core wires each when a pack first fills it, R1). **A new type fills the contract — never a branch in core** (no `isPharmacy`; core reads `usePack()`). A pack's `locales` may also override a core text (deep merge, e.g. the pharmacy pack's `wording.*.json`); core's own texts stay shop-neutral.
- **Loading**: `main.tsx` → `loadPack(packLoaders)` ([core/pack/load.ts](frontend_v2/src/core/pack/load.ts)) asks the PUBLIC `GetBranding` for the type (fallback: the cached branding, else retail), dynamic-imports ONLY that pack (own chunk: `pharmacyPack-*.js` / `retailPack-*.js`; the other is never downloaded — PACK-9/10 assert it from the browser's resource list), merges its texts + glossary into i18n, `setActivePack`, then `buildRouter(pack)` = core routes + that pack's. Another pack's URL is simply not in the router → "Halaman tidak ditemukan". `PackGuard` (core/app/Bridges.tsx) reloads the page if the server's type differs from the loaded pack, and tells an OWNER once per browser after a type change ("Jenis usaha sekarang …" + **Ganti nama aplikasi**, `core/pack/typeChange.ts`, PACK-15).
- **Roles**: `effectiveRole(pack, role)` maps a role the pack does not have to its alias (leftover Apoteker in retail = Kasir), same as the server; Pengguna shows the owner a warning bar "N pengguna masih Apoteker — ubah perannya" (`useOutOfPackCount`).
- **The rule is enforced by [src/packs.test.ts](frontend_v2/src/packs.test.ts)** (`npm run lint` runs it; also in `npm test`): core never imports a pack or the app root, a pack never imports another pack, core never names a `pack.<type>.*` text, the restaurant pack follows the same rules (PACK-7); plus what each pack adds (PACK-8).

## Analytics — metric framework
Self-describing metrics owned by each service (`metric_iface` options, `internal/metric`), event-fed daily report tables, one composed report page at `/analytics`. Full section (moved verbatim): [docs/analytics.md](docs/analytics.md).
- **HARD RULE exceptions, for the analytics report only:** Pagination: `<Pagination>`'s no-total mode (`hasNext` / `rowCount` / `maxPageSize`). Charts: `<BarChart>` joins `TrendChart` under the same `chartTheme`/`CHART_SERIES` rules.

## Sales model (Phase 3)
Customers, sale state machine (DRAFT → COMPLETED/VOIDED), FEFO consumption, POS/cashier UI, refunds, order history. Full section (moved verbatim): [docs/sales.md](docs/sales.md).

## Purchasing model (Phase 5)
`purchasing_iface.v1`: purchase orders (editable rule, send/receive/close/void), receipts, returns, supplier payments + ledger, price agreements. Full section (moved verbatim): [docs/purchasing.md](docs/purchasing.md).
- **Purchase cost basis — PPN is CAPITALIZED into `batches.cost_price` (HARD RULE)**: what a receipt stamps as inventory cost is the PO line **net of its line discount and INCLUSIVE of PPN**. PPN masukan is unrecoverable for a **non-PKP** shop, so it is part of what the goods cost; leaving it out understated COGS and overstated every margin figure by the rate. There is **one derivation, `common.NetUnitCost`** ([service/common/purchasecost.go](backend/internal/service/common/purchasecost.go)) — do not inline the arithmetic anywhere:
  - **Three Go callers, and they must never drift**: `CreateReceipt` (what a batch *gets*), `product.enrichStock` and `GetProductsSummary` (what it *will* get, i.e. the Ongoing tiles). Ready and Ongoing valuation sit on the same basis only because all three call it. `CreateReceipt` calls it twice: per base for `cost_price`, and per PACK (`subtotal`, base qty ÷ factor, the line's `pack_cost_price`) for the lot's exact `cost_pack_price` — see "Exact pack cost" under Units of measure. `frontend/src/lib/purchaseLine.ts` (`netUnitCostFrom` / `netUnitCostOf`) mirrors it for the on-screen preview — **change one side, change both**.
  - **Scale before rounding, round once.** `(subtotal×(100+rate) + qty×50) / (qty×100)`. At rate 0 this is bit-for-bit the pre-PPN formula, so a PO without PPN costs exactly as it always did (pinned by `TestNetUnitCost_ZeroRateMatchesLegacyFormula`).
  - **The Receive dialog has NO unit-cost input** ([purchaseOrderDialogs.tsx](frontend/src/routes/purchasing/purchaseOrderDialogs.tsx)): the cost is fully determined by the PO line, so the request omits `unit_cost_price` and its **0 default IS the "derive it" signal**. Don't re-add the field — the only thing it can express is a receive contradicting the order it fulfils. It used to pre-fill the PO line's GROSS cost, which made the `if unitCost == 0` branch dead code: line discounts silently never reached `cost_price` for months, despite the comment claiming they did. The proto field + backend branch survive as an API-level escape hatch; a value sent that way is read on the same basis as the PO's entered costs (per base unit, PPN-exclusive) and is scaled too, so PPN never depends on which lines were overridden.
  - **Historical batches keep their old basis** — `cost_price` is a stored fact with no PPN recorded alongside it, so no backfill is possible. Margin on a product shifts by the rate the first time it is restocked after this landed.
  - **`cart_discount` still does NOT reach `cost_price`** (it is applied at PO level and never allocated to lines) — a known, separate gap, not fixed here.
  - **If the shop becomes PKP**, crediting PPN masukan *and* capitalizing it here would double-count. Make it a setting before that happens.

## Receipt printing (Phase 7-printer)
ESC/POS receipts over raw TCP from the backend (`internal/printer`), receipt settings and templates. Full section (moved verbatim): [docs/printing.md](docs/printing.md).

### Product barcode labels (`Print barcode` on product detail)
The SKU IS the barcode; label sheets via `jsbarcode` (never hand-roll the symbology). Full section (moved verbatim): [docs/printing.md](docs/printing.md).

### Print connector (WargaPOS-style) — server pushes, a separate Windows program prints
`cmd/connector` Windows program dials the server over a `ConnectorService.Connect` server-stream and prints pushed jobs through the Windows spooler. Full section (moved verbatim): [docs/printing.md](docs/printing.md).
- **Windows-dep isolation (HARD RULE)**: `alexbrainman/printer` is in `go.mod` but imported ONLY by [cmd/connector/spooler_windows.go](backend/cmd/connector/spooler_windows.go) (`//go:build windows`); the `//go:build !windows` `spooler_other.go` stub keeps `cmd/server` + the test suite compiling on Linux CI without ever linking it (verified: `go list -deps ./cmd/server` has no alexbrainman). The connector dials the plain-HTTP LAN server-stream with an explicit **h2c `http2.Transport`** (h2c is already on server-side via `SetUnencryptedHTTP2`).

## e-Faktur / tax invoice (Phase 7 sub-project 2)
Bookkeeping only (NSFP pool + tax invoices + CSV), no live DJP client. Full section (moved verbatim): [docs/tax-bpjs.md](docs/tax-bpjs.md).

## BPJS Kesehatan (Phase 7 sub-project 3 — STUB)
Local claim tracking stub, no live BPJS API. Full section (moved verbatim): [docs/tax-bpjs.md](docs/tax-bpjs.md).

## Multi-branch (Phase 8) — DEPRECATED, superseded by the Warehouse model
Dormant: `branches` / `branch_iface` remain in code but the app no longer reads or writes `branch_id`; the Warehouse model replaced it. Full section (moved verbatim): [docs/warehouses.md](docs/warehouses.md).

## Production hardening (Phase 9)
Login rate limit, audit log, owner-issued password reset tokens, slog JSON logging, `make backup`, DEPLOYMENT.md runbook. Full section (moved verbatim): [docs/operations.md](docs/operations.md).

## Database backups
Per-timestamp backup folders (in-app `BackupService`, `make backup`, Windows .bat), schedule, download/upload, in-app restore with the maintenance gate. Full section (moved verbatim): [docs/operations.md](docs/operations.md).

## Prescriptions / resep (pharmacy mode) — REBUILT for dual-mode
Resep rebuilt for dual-mode: keyed on `product_id`, per-RPC-file service, POS Rx enforcement (`assertRxCovers`), APOTEKER authority, pharmacy-only via the business gate. Full section (moved verbatim): [docs/prescriptions.md](docs/prescriptions.md).

## Inventory model
Money as BIGINT minor units, insert-only `stock_movements` ledger (stock = SUM), FEFO, batches, product prices, grosir tiers, discounts. Full section (moved verbatim): [docs/inventory.md](docs/inventory.md).
- **Concurrency / per-lot locking (HARD RULE)**: because stock is a `SUM` over the ledger (no balance column), under Postgres READ COMMITTED two concurrent transactions can each read the same availability and both insert → **oversell**. So **every stock-*consuming* path takes a `FOR UPDATE` lock on the `batches` row(s) before the read-check-insert**, using the `batches` row as the per-lot mutex. Helpers `lockBatchesByID(tx, ids)` / `lockBatchesByMedicine(tx, medicineIDs)` ([service/batches.go](backend/internal/service/batches.go)) lock in deterministic **`ORDER BY id`** order (one statement) so concurrent txs serialize per lot and never deadlock. Used by `CompleteSale` (locks the cart's medicines' lots before FEFO), `CreateTransfer` (line batches before the source-avail check), `RecordMovement`, and `CompleteStocktake` (before the negative guard). Additive paths (`CreateReceipt`/`CreateBatch` — PURCHASE only adds) need no lock. Stays on READ COMMITTED; no SERIALIZABLE/retry.

## Lot expiry — fast entry, product defaults, corrections
`<ExpiryInput>` pack-style entry (0327 = end of Mar 2027), product expiry defaults, audited expiry corrections. Full section (moved verbatim): [docs/inventory.md](docs/inventory.md).

## Units of measure (box / strip / tablet)
Stock stored in the smallest base unit; `medicine_units` pack factors convert only at the edges. Full section (moved verbatim): [docs/inventory.md](docs/inventory.md).

## Stocktake model
Stocktake sessions + lines (DRAFT/COMPLETED/VOIDED), adjustments posted as ledger movements. Full section (moved verbatim): [docs/inventory.md](docs/inventory.md).

## Warehouse model (multi-warehouse / gudang)
Stock partitioned per warehouse; memberships, the active warehouse, transfers (FEFO, never an expired lot). Full section (moved verbatim): [docs/warehouses.md](docs/warehouses.md).

### Manufacturer (pabrik) — the maker, distinct from the supplier
Pabrik (maker) is separate from pemasok (seller); product approved sources vs the lot's actual maker. Full section (moved verbatim): [docs/inventory.md](docs/inventory.md).
- **"Which pabrik" is TWO facts, and they live in two places (HARD RULE).** A shop buys the same generic from several factories, so `products.manufacturer_id` alone could not hold the answer: restocking from a second pabrik overwrote it, and since nothing else recorded a maker, every earlier lot was silently relabelled. Migration `00060` splits it:
  - **`product_manufacturers` (product ↔ manufacturer) = who MAY make it.** The approved-source list. It is intent: it constrains the restock form's picker and answers a buyer's "who can I order this from". It can never say what is on the shelf.
  - **`batches.manufacturer_id` = who DID make it.** Stamped by `CreateReceipt` from the purchase-order line (`purchase_order_items.manufacturer_id`), which is the only place the answer exists — a delivery's maker is read off the invoice, not derived from the catalog. **This is the single row that records the maker of physical stock**, so it is what a recall, a dispensing question and the batches page's Pabrik filter all read. **Both hand-entry paths can set it**, and should — `CreateBatch` (the Batches drawer) and `ImportStock` (the opening-stock CSV, by the pabrik **CODE**: a hand-authored file is keyed by business codes like `sku` and `unit`, never a UUID, and code is globally unique where a NAME is unique only among ACTIVE rows, so a name column would go ambiguous the moment a factory was archived). An unknown code fails **that row only**, like an unknown unit does — one typo must not reject the other 399 lines. `CreateBatch`: that drawer is the one place a person is holding the box with the factory printed on it. It checks the id EXISTS but **accepts an ARCHIVED maker** — the deliberate asymmetry with an approved-source list, which refuses one. A list is intent (you cannot start sourcing from a retired factory); a lot is a record of what happened, and hand-entered stock may genuinely come from one. Same posture as `CreateReceipt`. NULL on every pre-00060 lot, permanently: the fact was never captured, and deriving it from the product's current maker would invent provenance.
  - **`products.manufacturer_id` survives as the PRIMARY** — a denormalized pointer into the list, the same relationship `unit_price` has with `product_prices`. The server keeps it a member of its own set; dropping it hands the title to what remains, and clearing the list clears the pointer rather than dangling it.

### Stock in without a restock order (import, Tambah batch, Koreksi stok) — frontend_v2
frontend_v2 import dialog (server `dry_run` verdict), Tambah batch, Koreksi stok. Full section (moved verbatim): [docs/frontend-v2-features.md](docs/frontend-v2-features.md).

### Exports and labels (frontend_v2)
Exports read ALL pages via `core/lib/fetchAll.ts`; product labels. Full section (moved verbatim): [docs/frontend-v2-features.md](docs/frontend-v2-features.md).

### App shell: old links, missing records, warehouse switch, bell (frontend_v2, P3)
P3: `core/app/legacy.ts` redirects, missing-record pages, warehouse switch, low-stock bell. Full section (moved verbatim): [docs/frontend-v2-features.md](docs/frontend-v2-features.md).

### Find by date (frontend_v2, P4)
P4: date filters per list, "Lihat semua waktu", Batch received/expiry ranges (DATE-1..13). Full section (moved verbatim): [docs/frontend-v2-features.md](docs/frontend-v2-features.md).

### Pharmacy and till edges (frontend_v2, P5)
P5: "Wajib scan resep" off = no Rx gate, inline new patient, Ubah only while nothing dispensed, till edges (RX-8..10, POS-19..21). Full section (moved verbatim): [docs/frontend-v2-features.md](docs/frontend-v2-features.md).

### Restock order as a document (frontend_v2, P6)
P6: PO page as a document (receipts/returns/payments), cost per base unit, Buat PO autosave, "Di luar akun" owner-only (RESTOCK-24..32). Full section (moved verbatim): [docs/frontend-v2-features.md](docs/frontend-v2-features.md).

### Money lookups (frontend_v2, P7)
P7: Kas & bank Mutasi period + Jenis filters, Rekap, Analitik filters, refunds metric, a cashier's longer periods. Full section (moved verbatim): [docs/frontend-v2-features.md](docs/frontend-v2-features.md).

### Password reset (frontend_v2, P8)
P8: `/reset` redeem page, owner token dialog, stable `password_reset.*` tokens (RESET-1..5). Full section (moved verbatim): [docs/frontend-v2-features.md](docs/frontend-v2-features.md).

### Retail polish (frontend_v2, P9)
P9: expired lots never sold in any type, shop-neutral core texts, retail wording guard (RETAIL-1..4). Full section (moved verbatim): [docs/frontend-v2-features.md](docs/frontend-v2-features.md).

### Restaurant pack skeleton (frontend_v2 + backend, R1)
- **`business.type: restaurant` now starts** (`business.Resolve` binds it like the other two; P0's `ErrRestaurantNotAvailable` is gone). The pack is `frontend_v2/src/business/restaurant/` (`menu.ts` / `routes.tsx` / `restaurantPack.ts` / `texts.{id,en}.json` / README), loaded by `src/packs.ts`. Decisions + accepted screens: the justmart-development skill reference `restaurant-pack.md`; build order R2..R10 in the pack README.
- **Sidebar = the resto mockups**: Dasbor, Kasir, Pesanan, Menu, Bahan baku, Inventori (batch, mutasi, opname, pindah stok, kategori, gudang), Pembelian (restok, pemasok, kesepakatan harga, pabrik), Pelanggan, Analitik, Laporan, Kas & bank; Pengguna, Pengaturan. Brand = lucide `Utensils`, `public/favicon-restaurant.svg`. Glossary: product = "menu", plus `ingredient` (bahan baku) / `order` (pesanan) keys only this pack defines.
- **Roles (migration 00075, both engines)**: `ROLE_WAITER = 5` (UI **Pelayan**: orders + tables, never money) and `ROLE_KITCHEN = 6` (UI **Dapur**: the KDS only), stored `WAITER` / `KITCHEN` (users.role CHECK widened; SQLite rebuilds `users` like 00035, carrying `avatar_updated_at`). `user/roles.go` `rolesByMode[restaurant]` = OWNER, PHARMACIST, CASHIER, WAITER, KITCHEN; a pharmacy/shop refuses them, a restaurant refuses APOTEKER. **No default access**: every RPC lists its roles, and in R1 both roles are listed only on `ListUserWarehouses` + `SetDefaultWarehouse` (+ the authn-only own-account RPCs). `internal/auth/restaurant_policy_test.go` pins the EXACT grant list and that neither ever reaches CompleteSale / ReceiveSalePayment / RefundSale / PayPurchase / Keuangan: R7 widened WAITER (the Meja floor, menu reads, dish writes on a table's bill; see "Meja" below); R8 widened KITCHEN to the kitchen screen only (GetKitchenSetup, ListTickets, FinishTicket, ReopenTicket, StrikeLine, ReprintTicket, ListSaleTickets, ListVoidLog), never money.
- **Aliases**: a leftover APOTEKER is a Kasir in a restaurant too; a leftover WAITER / KITCHEN in a pharmacy or shop is **not** aliased (turning a Pelayan into a Kasir would hand them the till): they keep the role, see only their profile, until the owner changes it. `common.CanSeeCost` does not list them (they read no catalog screen yet).
- **Pack roles**: groups staff = OWNER, PHARMACIST, CASHIER; managers = OWNER, PHARMACIST; till = CASHIER. Pelayan and Dapur are in NO group. Restaurant page overrides: `pos` roles "staff", `orders` label Pesanan, `products` label Menu (lists `ProductKind.ITEM`), `dashboard` `menuRoles: "staff"` (new optional `PageDef.menuRoles`: who sees a page in the menu when fewer than may open it). Pack pages: `ingredients` (`/ingredients`, managers), `tables` (`/tables`, WAITER), `kitchen` (`/kitchen`, KITCHEN); the last two say what comes there until R7/R8. "/" sends a Pelayan to /tables and Dapur to /kitchen (the pack wraps core's dashboard route). Pengguna's roleText for the two roles is in the pack's locales.
- **Core change for work routes**: `RequirePage work` — a role that may not open a full-screen work route (the Kasir) is sent to "/" instead of the NoAccess page, which cannot draw outside the Shell (it crashed with "useSanAppShellStyles returned undefined").
- **Product kinds are CORE** (`products.product_kind` TEXT NOT NULL DEFAULT 'ITEM', no CHECK — the service validates, like Keuangan's kinds): `ITEM` = sold at the till (every pharmacy/retail product, a restaurant's menu item), `INGREDIENT` = bahan baku, stocked/bought/counted/moved but never sold. Proto `ProductKind` on `Product.kind` (39), `CreateProductRequest.kind` (UNSPECIFIED = ITEM), `UpdateProductRequest.kind` (`optional`: absent = unchanged, the old frontend never sends it), filters on `ListProducts` / `GetProductsSummary` / `SearchProducts` (UNSPECIFIED = every kind; part of the shared `productFilters`, so list and summary stay in parity). `SaleService.AddItem` refuses an INGREDIENT with **`sale.product_not_sellable`** (FailedPrecondition); frontend_v2's till reads its catalog with `kind: ITEM`. `common.NormalizeProductKind` / `IsSellableKind`.
- **frontend_v2 catalog views** (`core/routes/products/view.ts`): `ProductsPage({ view })` takes a `CatalogView` (kind, list path, icon, text keys); core's `/products` uses `PRODUCTS_VIEW` (every kind). A pack page renders core's list narrowed to one kind with its own words (restaurant: `MENU_VIEW` ITEM, `INGREDIENTS_VIEW`). The add button opens `/products/new?kind=ingredient` with `{ back, title }` in the navigation state; the form keeps the kind (`ProductForm.kind`) and asks no sell price for an ingredient. The import (it makes ITEMs) is hidden on an INGREDIENT view.
- **`justdev seed --type restaurant`** (`devshop/restaurant.go`): **Kedai Senja**, an EMPTY first-run restaurant: 5 categories (Kopi, Non-kopi, Makanan, Camilan, Paket), 30 menu items (no stock, no recipes yet), 40 ingredients in recipe units (g / ml / butir / pcs, bought in kg / l) received from 3 suppliers in one order each, Admin + Kasir + 2 Pelayan + Dapur (`pelayan@dev.local`, `dapur@dev.local`, `dev12345`), Kas Kasir + QRIS as the takings accounts; no sale, no backdate. The floor (3 areas / 24 tables) and the 2 stations (Dapur, Bar) are data in `restaurantFloor`, seeded once R7/R8 give them a model.
- e2e: `NewShop(t, V2(), Business("restaurant"))` (`backend/e2e/browser/v2_restaurant_test.go`). Acceptance: `docs/acceptances/app/restaurant.md` (RESTO-1..11), PACK-3 / PACK-7 reworded.

### Recipe engine (core) + Menu / Bahan baku screens (restaurant, R2)
R2: core recipe engine (migration 00076, `RecipeService`, one level deep, FEFO ingredient draw with deficit lots, HPP/food cost, availability) + restaurant Menu / Bahan baku screens (RESTO-12..29). Full section (moved verbatim): [docs/restaurant.md](docs/restaurant.md).

### Service charge, Bagi bayar and Bayar nanti (restaurant, R3)
R3: migration 00077 (sales service charge + open-order columns, `order_queue_counters`, `sale_tenders`), Servis % setting (restaurant only, own "Pendapatan servis" line in statements / analytics / receipts), restaurant-only split payment (`CompleteSaleRequest.tenders`, payment_source SPLIT, Keuangan posts per account), Bayar dulu / Bayar nanti (`SendSale`, `ListOpenOrders`, Belum bayar tab; a sent order is never swept or discarded) (RESTO-30..47). Full section: [docs/restaurant.md](docs/restaurant.md).

### Buka / Tutup kasir — cash shifts (core, every business type, R4)
R4: migration 00078 (`cash_drawers`, `cash_shifts`, `cash_shift_moves`; shift ids on sales / refunds / sale_payments / finance entries), `ShiftService` (drawers per warehouse, open with float, kas masuk / keluar, close with a count per note + coins, report, history), "Wajib buka kasir" (`require_shift`: ON = CompleteSale needs an open shift, `shift.required`), Keuangan via events `shift_cash_moved` (INCOME/EXPENSE "Kas masuk/keluar laci") and `shift_closed` (ADJUSTMENT "Selisih kas"); frontend_v2 drawer chip + windows on the Kasir, `/shifts`, `/shifts/report/:id`, Pengaturan ▸ Kasir & laci, owner bell (SHIFT-1..14). Full section: [docs/sales.md](docs/sales.md) "Buka / Tutup kasir".

### Menu options / Pilihan (restaurant, R6)
R6: migration 00079 (`menu_option_groups`, `menu_options`, `menu_option_ingredients`, `sale_item_options` frozen picks; `sale_items.note/options_key/options_price`), `ModifierService` (restaurant-only in the gate; till roles read + mark Habis, managers write), AddItem `option_ids`/`note`/`options_chosen` (defaults on a scan; refused outside a restaurant with `sale.options_not_available`), `SetItemOptions`, option ingredients drawn at CompleteSale, receipt prints options + "Catatan:"; frontend_v2 pack slot `posOptionsDialog` (core Kasir) + the restaurant's options dialog and Pilihan tab (RESTO-48..63). Full section: [docs/restaurant.md](docs/restaurant.md).

### Kasir resto (restaurant, R5)
R5: the restaurant pack's own Kasir at `/pos` (`frontend_v2/src/business/restaurant/kasir/`, mockup resto_kasir_1; core's cashier untouched): category chips + photo grid (Habis / Belum dijual / Sisa N from `RecipeService.GetPortions` / Bahan kurang, count in the bill, "..." Habis switch), queue no. + name + Makan di sini / Bawa pulang / Ojol (F2 / F3 / F4 / F8 / Esc), Tunai / QRIS / Kartu as ONE tender (stored as that tender's CASH / NON_CASH source, not SPLIT), one button per counter flow, phone Menu -> Pesanan -> Bayar. Migration 00080 (`sales.order_type`, `sale_items.fired_qty`), `SaleService.SetOrderInfo` (restaurant only; numbers the draft), `kitchen_order_fired` outbox event from SendSale / a restaurant CompleteSale (stub until R8: no subscriber), receipt "Pesanan: …" (RESTO-64..71). Core seam: `usePosCart().change(op)`. Full section: [docs/restaurant.md](docs/restaurant.md).

### Meja: tables, open bills, Pisah bill, Pelayan (restaurant, R7)
R7: migration 00081 (`table_areas`, `dining_tables` per warehouse, archived not deleted; sales `table_id` / `guest_count` / `bill_label` / `waiter_user_id` / `bill_requested_at` / `split_parts`; `sale_tenders.part_no`), `TableService` (pos_iface, restaurant-only in the gate: floor, area/table setup, open/resume, move, merge, split per menu/portion, Bagi rata, Minta bill, close), `SaleService.PayBillPart` (equal parts as tenders, odd rupiah first via `common.NextPartAmount`, bill frozen after the first part, last part completes as SPLIT), a table's bill is never discarded or swept (`sale.on_table`), "Meja lama terbuka" setting (90 min), Pelayan writes dishes only on a table's bill (`sale.waiter_table_only`) and never reaches money RPCs; frontend_v2 work route `/tables` (MejaPage, TableOrderPage on the Kasir resto parts, SplitBillDialog, Pengaturan ▸ Meja & area) (RESTO-72..85). Full section: [docs/restaurant.md](docs/restaurant.md).

### Dapur: kitchen tickets, kitchen screen, BATAL (restaurant, R8)
R8: migration 00082 (`kitchen_stations` per warehouse routed BY CATEGORY + `kitchen_station_products` per-dish override, `kitchen_tickets` ORDER / VOID with rounds and a background `print_state`, `kitchen_ticket_lines` struck / amount / cooked, `sales.served_at`), `internal/kitchen` (Fire / Void inside the sale's tx, StatusFrom = Di dapur / Siap / Diantar never stored, the background ticket `Printer` started by `App.Run` in a restaurant, 80 mm `printer.RenderKitchenTicket`), `KitchenService` (pos_iface, restaurant-only in the gate: stations + settings for managers, the KDS RPCs for till roles + KITCHEN, ListReady / MarkServed for till + WAITER, ListVoidLog for EVERY role), BATAL on any qty drop / removal / option change / cancel of a fired dish (`reason` on SetItemQuantity / RemoveItem / SetItemOptions, anyone may), GetSale shares an OPEN order (DRAFT on a table or sent) with every till; frontend_v2 work route `/kitchen` (dark KDS), `/voids`, Pengaturan ▸ Dapur & printer, the menu item's Stasiun dapur, Siap on Meja / the bell / the order page (RESTO-86..100). Full section: [docs/restaurant.md](docs/restaurant.md).

## Keuangan / financial accounts (branch `accounting`)
Keuangan: accounts + append-only ledger fed by sale/refund/payment events over the in-process outbox + san_message bus; gaps (fees, income/expense, reverse, reconcile, Tutup buku), credit sales, SAK EMKM statements. Full section (moved verbatim): [docs/finance.md](docs/finance.md).
- **A split bill posts per account**: `SaleCompleted` / `SaleRefunded` may carry `postings` (money per account); `postFromEvent`'s sale-level idempotency is per (kind, sale, account). Detail: docs/restaurant.md R3.
- **Cash shifts post through events too**: `shift_cash_moved` (dedup `shift_move_id`) and `shift_closed` (dedup `shift_id`, ADJUSTMENT = Selisih kas) on the warehouse's CASH takings account resolved at enqueue time. Detail: docs/sales.md R4.
- **A single tender is not a split** (R5): CompleteSale with ONE tender stores that tender's source (CASH / NON_CASH) and keeps the tender row (the receipt names QRIS / Kartu); `SaleCompleted` posts as an ordinary cash / non-cash sale. Two or more tenders stay SPLIT. Detail: docs/restaurant.md R5.

## Known gaps (not yet implemented)
Not yet built: live BPJS / DJP clients, SMTP reset, /metrics, POS discounts, partial refunds, unit-aware Rx UI, scanner HID layer, force-logout, multi-node limiter; CI does not run `test-e2e` / `test-browser`. Full section (moved verbatim): [docs/known-gaps.md](docs/known-gaps.md).

## Out of scope (for the current phase)
Do not invent these without an explicit user request:
- Discount controls in POS (line + cart discounts)
- Multi-tenant / multi-branch (branch_id columns are placeholders only)
- Production deployment, CI, Dockerfiles for app code

## Update policy
Update this file when any of the following changes:
- A new top-level directory is added.
- A dependency is added, removed, or replaced.
- A convention is introduced or changed.
- A new service/proto package is added.
- The "current phase" or scope changes.

**Roadmap section is mandatory.** This file is the only place a fresh agent looking at the repo will learn what comes next. Keep the Roadmap table current: move the 🚧 pointer at the start of each phase; flip its row to ✓ shipped at the end. Per-phase implementation detail (schemas, RPC lists, file lists) lives in the per-user plan file, not here.

**Size cap.** Hermes loads only the first 240k chars of this file, so keep it a rules + map file (~150k chars max): a feature section's depth goes in `docs/<area>.md`, with a 1-3 line summary + link here. HARD RULEs stay in this file.

## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

Rules:
- For codebase questions, first run `graphify query "<question>"` when graphify-out/graph.json exists. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).

## graphify — project notes

The `## graphify` section above is **generated** by `graphify claude install`, which rewrites
everything from that heading to the next `##`. Project-specific guidance therefore lives in
[docs/graphify.md](docs/graphify.md) so a reinstall cannot overwrite it. Read that file before
relying on the graph.

The one thing the generated section gets wrong for this repo: `graphify update .` / `make graph`
is **AST-only**, so it cannot see the frontend↔backend ConnectRPC boundary (an HTTP call, not an
import — `queries/*.ts` will look disconnected from `service/*/*.go`), the `.proto` → generated
code chain, or the docs. Run **`make graph-full`** (`graphify extract . --backend claude-cli` — no
API key, uses the local `claude` CLI) when the graph must answer cross-stack or doc-aware
questions.
