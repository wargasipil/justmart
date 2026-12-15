# Acceptance tests

What Justmart must do, written as scenarios, each with the test that proves it and the result of the last run.
The report is [index.md](index.md) (generated). The scenarios live in `docs/acceptances/<context>/<feature>.md`.

## The table

Every feature file has one table with these columns:

|Id|Scenario Name|Test Type|Given|When|Then|Status|Fail Reason|
|-----|-----|-----|-----|-----|-----|-----|-----|
|RESTOCK-3|Admin sees the warehouse select on the create restock page|🟫 e2e_test|<ul><li>role Admin</li><li>access to 2 warehouses</li></ul>|<ul><li>open the create restock page</li></ul>|<ul><li>the warehouse select is visible and wider than 0</li></ul>|🔴 error|component width is 0|

- **Id**: `PREFIX-n`, unique across all files. Each file uses one prefix (`RESTOCK`, `POS`, ...); new rows
  take the next number. Never reuse or renumber an Id: tests point at it.
- **Given / When / Then**: `<ul><li>…</li></ul>`, one `<li>` per condition, in the shop's words.
- **Fail Reason**: filled by the run for `error`, `unimplemented` and `not_tested`; empty when `verified`.

### Status

| Status | Meaning |
|---|---|
| ⚪ not_tested | No test carries the Id yet, or its test was skipped or not reached. Every new row starts here. |
| 🟢 verified | Every test carrying the Id passed in the last run. |
| 🟡 unimplemented | The app does not do it yet. The test is marked not-built (see below), or the row was set by hand while the feature is missing. |
| 🔴 error | A test carrying the Id failed; the reason says which test and why. |

### Test Type

| Test Type | What runs | Where the test lives |
|---|---|---|
| 🟦 unit_test | Go handler tests (SQLite; `--postgres` adds Postgres) and TS unit tests | `backend/internal/**/*_test.go`, `frontend/src/**/*.test.ts`, `frontend_v2/src/**/*.test.ts(x)` |
| 🟪 integration_test | Go over-the-wire tests on a fresh SQLite file | `backend/e2e/*_test.go` (not `backend/e2e/browser`) |
| 🟧 component_test | Storybook stories as tests (`play` assertions) | `frontend/src/**/*.stories.tsx` |
| 🟫 e2e_test | Go browser tests on [san_e2e](https://github.com/wargasipil/san_e2e) (chrome-headless-shell), each against its own throwaway shop; Playwright only for a row still tagged in a spec | `backend/e2e/browser/*_test.go` (Playwright: `frontend/tests/e2e/*.spec.ts`) |

Pick the cheapest type that proves the scenario: a business rule is a `unit_test`; a flow across several
RPCs is an `integration_test`; how one component looks or behaves is a `component_test`; what a person
clicks through on a page (roles, navigation, the full flow) is an `e2e_test`. One row has one type. If a
scenario needs a rule check AND a click-through, write two rows.

## How a test carries an Id

| Framework | Mark | Not built yet (gives 🟡 unimplemented) |
|---|---|---|
| Go | a `// acceptance: POS-1` line directly above `func TestX(` (several Ids: `// acceptance: POS-1, POS-2`); the folder decides the type: `backend/e2e/browser` = e2e_test, the rest of `backend/e2e` = integration_test, anything else = unit_test | `t.Skip("unimplemented: <what is missing>")` |
| Playwright | `test("title", { tag: "@POS-3" }, async ({ page }) => …)` | `test.fixme("title", { tag: "@POS-3" }, …)` |
| Vitest unit | `@POS-3` at the end of the test name | `test.todo("… @POS-3")` |
| Storybook | `@WHSELECT-1` at the end of the story's `name` | |

Several tests may carry the same Id: the row is `verified` only when all of them pass. A test whose
type differs from the row's Test Type does not count (the run says so in Fail Reason).

## Running

```bash
make acceptance                          # everything (base suites + every row), SQLite
make acceptance ARGS="--only RESTOCK"    # one prefix, Id (RESTOCK-3), or context (inventory, inventory/restock)
make acceptance ARGS="--type unit_test"  # one test type
make acceptance ARGS="--skip-base"       # acceptance rows only
make acceptance ARGS="--postgres"        # also run Go unit tests on Postgres (needs `make up`)
make acceptance ARGS="--stories"         # also run every Storybook story in the base step (slow)
make acceptance-check                    # map each row to its tests and list problems; runs nothing
node scripts/acceptance/run.mjs --report-only   # rebuild index.md counts after adding rows; runs nothing
```

A run does three things, in this order:

1. **Base suites**: the regular tests without the acceptance ones: Go migration guards, Go unit tests
   (`make test-unit`'s packages), and web unit tests (vitest). The results go in the header of `index.md`.
2. **Acceptance tests**: only the tests carrying a selected Id, per Test Type. `e2e_test` runs the Go
   browser tests in `backend/e2e/browser` with `go test`: each test boots its own shop in the test process
   (the server's real Wire graph and root mux, fresh SQLite in a temp folder, 127.0.0.1, a free port) and
   serves the built SPA from `frontend/dist` (no Vite dev server). The build is redone first when its
   source is newer (`vite build`); run straight with `go test`, the harness refuses a stale build instead.
   A row still tagged in a Playwright spec runs on the old path (Go backend on `127.0.0.1:18080` + Vite on
   `127.0.0.1:15175`, fresh SQLite). `integration_test` uses a fresh SQLite file. None of them touches
   the dev database.
3. **Report**: Status and Fail Reason are written back into each selected row; `index.md` is rebuilt.

Run artifacts (server log, Playwright traces/screenshots, san_e2e artifacts of failed browser tests in
`e2e-artifacts/<Test>/`, JSON reports) stay in `.acceptance/run-<time>/` (gitignored; the last 3 runs are kept).

Run the browser tests by hand: `cd frontend && npx vite build`, then
`go -C backend test ./e2e/browser -run TestPos -v`. `SAN_E2E_HEADFUL=1 SAN_E2E_SLOWMO=300ms` shows the
browser; `JUSTMART_E2E_DIST=frontend_v2/dist` serves another build. The browser comes from
`go run github.com/wargasipil/san_e2e/cmd/san_e2e@v0.1.0 install` (or an installed Chrome).

The existing browser suite (`make test-browser`, dev stack + dev DB) is not part of the run.

## Adding a scenario

When a new behaviour is asked for or discussed:

1. Decide the context file (`docs/acceptances/<context>/<feature>.md`; create it with the table header
   if new) and the next free Id for its prefix.
2. Decide the Test Type (see above) and write Scenario Name, Given, When, Then in the shop's words.
3. Add the row with Status `⚪ not_tested` and an empty Fail Reason.
4. Write the test with the Id mark (or mark it not-built), then run
   `make acceptance ARGS="--only <Id>"`; the run sets the real Status.
5. Work done on a card or a branch is not finished until every behaviour it adds or changes has a row,
   and its summary lists those Ids with their Status.

Never set `verified` or `error` by hand: only a run writes them.
