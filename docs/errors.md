# Errors: typed errors, no verbose errors

San's design (2026-12-22, card E1; decisions 1a 2a 3b). The server never sends its own words
to a screen. A refusal the user should understand is a **typed proto message** carrying the
data the screen needs; the screen formats it in the user's language. Anything else leaves the
server as "Terjadi kesalahan (kode A1B2C3)" and the original goes to the server log under
that reference.

E1 built the foundation and migrated the **product** service. Cards E2..E5 migrated the rest on
this pattern (E2 POS/sales, E3 inventory, E4 purchasing/money, E5 the rest); E5 deleted
`common.TokenError`, so every refusal in `internal/service/**`, `internal/auth`, `internal/metric`
and `internal/business` is typed now. Rows: [docs/acceptances/app/errors.md](acceptances/app/errors.md) (ERR-*).

## On the wire

A typed error is a normal Connect error:

- **code**: the usual Connect code (AlreadyExists, InvalidArgument, FailedPrecondition, ...);
- **message**: the same STABLE token as before (`product.sku_taken`), so the old screens at
  `/lama` (which map tokens in `frontend/src/lib/serverErrorCatalog.ts`) keep working unchanged;
- **detail** (Connect error detail): ONE wrapper message, either the shared
  `error_iface.v1.CommonErr` or the service's own `<Service>Err`.

## Proto: shared vs per service

`proto/error_iface/v1/error.proto` holds the errors every service has, wrapped in `CommonErr`:

| case | message | data |
|---|---|---|
| `not_found` | `NotFoundErr` | `entity`, `id`, `name` |
| `taken` | `TakenErr` | `entity`, `field`, `value`, `other_id`, `other_name` |
| `invalid_field` | `InvalidFieldErr` | `field`, `rule`, `min`, `max`, `allowed`, `value` |
| `archived` | `ArchivedErr` | `entity`, `id`, `name` |
| `not_allowed` | `NotAllowedErr` | `action` |
| `insufficient_stock` | `InsufficientStockErr` | `product_id`, `product_name`, `unit_name`, `available`, `requested` |
| `lot_insufficient_stock` | `LotInsufficientStockErr` | the above + `batch_id`, `batch_number`, `warehouse_id`, `warehouse_name` (one lot in one warehouse; E3) |
| `internal` | `InternalErr` | `reference` |

Each service proto declares its OWN special cases only, in San's naming:

```proto
message SkuTakenErr { string sku = 1; string product_id = 2; string product_name = 3; }
message ProductServiceErr { oneof error { SkuTakenErr sku_taken = 1; ... } }
```

Rules:
- One message per error, named `<Thing>Err`; the wrapper is `<Service>Err` with a oneof named
  `error` (the guard finds wrappers by exactly that shape).
- Ids are `string` UUIDs. Send an id WITH the name a person reads (`product_id` +
  `product_name`); never image bytes (the screen shows the picture from the id).
- Use the shared case when it says it (a missing required field is `InvalidFieldErr{rule:
  "required"}`, an unknown record `NotFoundErr`); a per-service case only when the data or the
  sentence is specific (a taken SKU names the product that has it).
- `field` is the REQUEST field in snake_case (`unit_price`); the frontend turns it into
  lowerCamel (`unitPrice`) to find the form input and the label `serverErrors.fields.unitPrice`.
- `entity` is a stable word (`product`, `category`, `manufacturer`, `unit`, ...); its label is
  `serverErrors.entities.<entity>`.
- `rule` (InvalidFieldErr) is one of `required`, `min`, `max`, `range`, `allowed`, `date`,
  `max_bytes`, `max_len` (a text longer than `max` characters; added in E2), `not_zero` (E3),
  `format`; the
  text has a variant per rule (below).
- Money fields end in `_amount` / `_price` and dates in `_unix` (seconds; a calendar day is its
  shop-local midnight), so the screen shows Rupiah and a date. A record's `status` (DRAFT,
  COMPLETED, EXPIRED, ...) is sent as the stored word; the screen says it in words (below).
- A typed error inside a RESPONSE (an import's per-row result) carries the same messages as
  fields (`ImportProductResult.common_error` / `product_error`) with `message` = the token.

## Go: `internal/errs`

`backend/internal/errs` builds every typed error (code + token + detail); it replaced
`common.TokenError`, deleted in E5:

```go
errs.Required("product.required", "name")                          // InvalidArgument
errs.Min("product.unit_price_negative", "unit_price", 0)
errs.Invalid("product.expiry_months_invalid", &errorifacev1.InvalidFieldErr{Field: "expiry_default_months", Rule: "range", Min: 1, Max: 120})
errs.NotFound("product.not_found", "product", id, "")               // NotFound
errs.Taken("supplier.code_taken", "supplier", "code", code, otherID, otherName) // AlreadyExists
errs.Archived("category.archived", "category", c.ID, c.Name)        // FailedPrecondition
errs.NotAllowed("sale.not_own", "view_sale")                        // PermissionDenied
errs.InsufficientStock("sale.insufficient_stock", &errorifacev1.InsufficientStockErr{...})
errs.New(connect.CodeAlreadyExists, "product.sku_taken", &inventoryifacev1.ProductServiceErr{
    Error: &inventoryifacev1.ProductServiceErr_SkuTaken{SkuTaken: &inventoryifacev1.SkuTakenErr{...}},
})
```

Keep the token the old screens already map (it is the `/lama` contract). A new refusal gets a new
`<domain>.<reason>` token too. Readers for tests: `errs.Token(err)`, `errs.CommonOf(err)`,
`errs.Detail[*inventoryifacev1.ProductServiceErr](err)`.

A plain database / Go failure stays `connect.NewError(connect.CodeInternal, err)` (or the raw
`err`): the gate hides it. Never wrap prose (`errors.New("x not found")`, `fmt.Errorf(...)`)
in `connect.NewError`.

## The gate (interceptor)

`errs.NewInterceptor()` is mounted twice in `internal/server/providers.go`: outermost (covers
the auth interceptor's own refusals) and right inside the auth interceptor (knows the caller for
the log line). `errs.Sanitize` decides:

| error | leaves the server as |
|---|---|
| has a detail (typed) | unchanged |
| a legacy token (`supplier.code_taken`, services not yet migrated) | unchanged |
| not a Connect error, `CodeInternal` prose, `CodeUnknown` | `CodeInternal` + `internal.error` + `InternalErr{reference}`; logged at error level |
| NotFound prose | NotFound + `common.not_found` + `CommonErr.not_found{}` |
| PermissionDenied prose | PermissionDenied + `common.not_allowed` + `CommonErr.not_allowed{}` |
| Unauthenticated prose | Unauthenticated + `auth.unauthenticated` (logged at debug: every expired access token) |
| prose under any other code | that code + `internal.error` + `InternalErr{reference}`; logged |

The code is kept (except Unknown) because clients branch on it: Unauthenticated starts the
token refresh, Login reads InvalidArgument / ResourceExhausted. A code carries no server text.
The log line (slog) has `procedure`, `error` (the original), `reference` and `user_id`.
The reference is 6 characters from an alphabet without 0/O/1/I, readable over the phone.

A response that carries row errors (ImportProducts) hides a raw row error the same way
(`errs.Sanitize`), so the row reads "Terjadi kesalahan (kode X)".

## Texts (frontend_v2)

Texts live in frontend_v2's own locales, `frontend_v2/src/core/locales/{id,en}.json`, under
`serverErrors` (merged per group with the shared locales' token texts, `core/lib/i18n.ts`):

- `serverErrors.<wrapper>.<case>`: wrapper = the message name minus `Err` in lowerCamel
  (`CommonErr` → `common`, `ProductServiceErr` → `productService`), case = the oneof field in
  lowerCamel (`skuTaken`). Placeholders are the case message's fields in lowerCamel
  (`{{productName}}`).
- An `InvalidFieldErr` text may have a variant per rule: `invalidField_required`,
  `invalidField_min`, ... (i18next context = `rule`); the base `invalidField` is the fallback.
- `serverErrors.entities.<entity>` and `serverErrors.fields.<field>` label `entity` / `field`
  (`unknown` for an empty or unlisted one); `serverErrors.statuses.<status lowercase>` says a
  `status` field (E2; an unlisted status shows lowercase as is).
- Values are formatted as the app shows them: numbers grouped per language, `min`/`max` of a
  `max_bytes` rule as KB/MB, a field named `*Price` / `*Amount` as Rupiah, `*Unix` as a date,
  lists joined.

## Reading them (frontend_v2)

- `core/lib/typedErrors.ts`: `TYPED_ERRORS` lists every wrapper schema the app decodes (**a
  migrated service adds its `<Service>ErrSchema` here**); `typedErrors(err)`,
  `formatTypedError(te)`, `typedErrorFromMessages(...)` (for errors inside a response).
- `describeError(err)` (toasts): a typed error first, then an older token's text, then
  Unavailable / NotFound / PermissionDenied words; any other server message is the generic
  text, never shown as is.
- `serverFieldError(err)` (forms): the field from the typed error (`field`, lowerCamel), else
  the token catalog's field for that token; the message is the formatted sentence.
- **The failed toast (card E6)**: its second line is the time, or a hidden server error's
  reference and the time (`K7Q2ZP · 14:02`, the code the owner reads out over the phone and
  support finds in the log). Never a Connect code word (`FAILED_PRECONDITION`), a status
  number, `HTTP 500` or `NETWORK_ERROR`. `errorCode(err)` returns the reference (following an
  Error's `cause`, so `new Error(sentence, { cause: err })` keeps it) or `""`.
  `core/lib/notify.ts` is the ONE place that applies it: it installs `failedOptions` on the
  kit's `notify.failed` / `notify.loadError` (so the kit's own ConfirmDialog, FormDialog,
  FormPage, SanForm, ImportDialog and JobDialog toasts follow it too), ignores a caller's
  `code`, fills `description` with `describeError(error)` when the caller gave none, and is
  where every file imports `notify` from (vitest `core/lib/notify.test.ts`, ERR-53, fails on
  an import of `notify` straight from the kit). e2e: ERR-51 (typed = time only), ERR-52
  (hidden = reference · time).

## Guard tests (they fail when someone forgets)

- `internal/errs/guard_test.go` `TestGuard_EveryErrorCaseIsTranslated` (ERR-6): walks every
  registered `*Err` wrapper; each case needs a text in BOTH locale files and its placeholders
  must be fields of the case message. `TestGuard_EveryGenPackageImported` makes sure a new gen
  package is blank-imported there.
- `TestGuard_NoVerboseErrorsInMigratedServices` (ERR-7): an AST scan of
  `internal/service/**`: no `connect.NewError(code, errors.New|fmt.Errorf(...))` and no
  `common.TokenError` in any service package, nor in `internal/auth`, `internal/metric` and
  `internal/business` (they answer RPCs too). The `notMigrated` allowlist is EMPTY since E5 and
  `TokenError` is gone: a new refusal is typed from its first line.
- `internal/errs/interceptor_test.go` (ERR-1..3): the gate's rules and the wire round trip.
- vitest `frontend_v2/src/core/lib/typedErrors.test.ts` (ERR-8, ERR-11): formatting in id + en,
  fields, references, import rows.

## Migrating a service (E2..E5 checklist)

1. Add `<Thing>Err` messages + `<Service>Err` to the service proto for its special cases;
   `buf generate` (revert line-ending-only gen churn).
2. Replace every `common.TokenError` and prose `connect.NewError` in its package with
   `errs.*` (same tokens), naming the data (ids + names, the field, limits).
3. Delete the package from `notMigrated` in `guard_test.go`.
4. Add the wrapper schema to `TYPED_ERRORS` in `core/lib/typedErrors.ts`.
5. Add the texts (id + en) under `serverErrors.<service>.*`, and any new `fields.*` /
   `entities.*` labels; run `go test ./internal/errs/`.
6. Co-located tests assert the detail's data (`errs.Detail[...]`), on SQLite and Postgres.
7. Rows in `docs/acceptances/app/errors.md` (or the area's file) for what the user now sees.

## E2 notes (POS and sales)

E2 migrated `sale` (incl. Tempo), `prescription`, `customer`, `shift` and the shift check in
`common.TillShift`. Wrappers: `pos_iface.v1.SaleServiceErr`, `ShiftServiceErr`,
`prescription_iface.v1.PrescriptionServiceErr` (customer needs only `CommonErr`). Pattern changes:

- the `max_len` rule and `serverErrors.statuses.*` (above);
- a shared case may keep its old code: `errs.Common(code, token, c)` (`sale.not_own` stays
  InvalidArgument on a cashier filter, a gone prescription on a cart stays FailedPrecondition);
- short stock is the shared `InsufficientStockErr` in the sale line's unit ("3 strip") when the
  quantities divide evenly by it, else in the base unit;
- prose that had no token got one (`sale.not_completed`, `sale.refund_window_passed`,
  `sale.rx_required`, `sale.rx_*`, `sale.unit_not_sellable`, `sale.not_own`,
  `prescription.not_found` / `not_active` / `date_invalid` / `issued_at_required`,
  `customer.not_found`, ...), and each is in the old `serverErrorCatalog.ts` so `/lama` shows
  a sentence instead of the generic text.

## E3 notes (inventory)

E3 migrated `batch`, `stock`, `stocktake`, `transfer` (transfers + requests), `warehouse`,
`category`, `unit`, `manufacturer`, `priceagreement`, `productdiscount`, `productpricetier`.
Wrappers: `inventory_iface.v1.BatchServiceErr`, `CategoryServiceErr`,
`PriceAgreementServiceErr`, `ProductPriceTierServiceErr`, `stocktake_iface.v1.StocktakeServiceErr`,
`warehouse_iface.v1.StockTransferServiceErr`, `TransferRequestServiceErr`, `WarehouseServiceErr`
(stock, unit, manufacturer and discounts need only `CommonErr`). Pattern changes:

- a new shared case `LotInsufficientStockErr` (`errs.LotInsufficientStock`): short stock of ONE
  lot in ONE warehouse (transfers, Koreksi stok, an opname that would go negative), in the base
  unit; a lot without a batch number reads "lot —". Product-level short stock (a transfer
  request) stays `InsufficientStockErr`;
- the rule `not_zero` (a quantity that may be negative but not 0);
- names in a detail are looked up best-effort (`service/common/errnames.go`): a missing row or a
  failed read gives `""`, never a second error;
- the stock import's rows carry `ImportStockResult.common_error` / `batch_error` like the product
  import; frontend_v2 reads them (`stockRowReason`) and an untyped row shows the generic text;
- `unit.name_taken` used to answer for ANY database error on insert; it is now a pre-check that
  names the other unit (`TakenErr`), and other insert errors go to the gate.

## E4 notes (purchasing and money)

E4 migrated `purchasing` (restock orders, receipts, returns, supplier payments), `supplier`,
`finance` (Kas & bank, Tutup buku, Aset tetap, Pajak) and `statement` (Laporan, tax settings),
plus Tutup buku's shared check `common.RefuseClosedPeriod` (so a sale payment refused there is
typed too). Wrappers: `purchasing_iface.v1.PurchaseOrderServiceErr`, `PurchaseReceiptServiceErr`,
`PurchaseReturnServiceErr`, `PurchasePaymentServiceErr` (the shared case messages
`OrderStatusErr` / `UnitNotPurchasableErr` live in `order.proto` and are reused), and
`finance_iface.v1.FinanceServiceErr` (supplier and statement need only `CommonErr`).
Pattern changes:

- three InvalidFieldErr rules: `not_future` (a date that has not come yet: a payment, a posting,
  a tax month), `max_days` (a period longer than `max` days) and `month` (not `YYYY-MM`);
- a Keuangan `kind` (`kind` or a field ending in `Kind`: INCOME, EXPENSE, TRANSFER, ...) is said
  in words through `serverErrors.kinds.<kind lowercase>`, like `status`;
- a field ending in `MonthUnix` shows as month + year ("November 2026"); a `year` field's
  min / max / value is never grouped ("2026", not "2.026");
- field names follow the frontend's token catalog where the dialogs already map them ("date" for
  any date a hand posting is dated, "amount", "account_id", "paid_on"), so a refusal stays on the
  input it was on; a case without a field (PeriodClosedErr, PurchaseOverpayErr) keeps the token's
  catalog field;
- receiving more than remains (`ReceiveExceedsRemainingErr`) and a return larger than the lot
  holds (`LotInsufficientStockErr`) are in the line's unit when the figures are whole units of
  it, else in the base unit, like E2's short stock;
- prose that had no token got one: `supplier.id_required` / `not_found`,
  `purchasing.id_required` / `po_not_found` / `receipt_not_found` / `return_not_found` /
  `returned_at_invalid` / `date_invalid` / `not_sendable` / `not_voidable`, each in the old
  `serverErrorCatalog.ts`;
- internal failures that were wrapped as `connect.NewError(CodeInternal, fmt.Errorf(...))` are
  returned as plain errors; the gate hides them the same way.

## E5 notes (the rest)

E5 migrated `user`, `auth` (Login, the session gate in `internal/auth`), `settings` (incl. the
receipt logo and the self-update), `backup` (incl. restore and the U1 pre-upgrade backup's
`pg_dump`), `branch`, `connector`, `common` (printing, the default warehouse), `restoreport`,
`internal/metric` and the pack gate (`internal/business`), and the restaurant pack (`table`,
`kitchen`, `channel`, `modifier`, `recipe`). Wrappers: `user_iface.v1.AuthServiceErr`,
`UserServiceErr`, `settings_iface.v1.SettingsServiceErr`, `backup_iface.v1.BackupServiceErr`,
`connector_iface.v1.ConnectorServiceErr` (every printing refusal, from any service),
`pos_iface.v1.TableServiceErr`, `KitchenServiceErr`, `ChannelServiceErr`,
`inventory_iface.v1.RecipeServiceErr`, `ModifierServiceErr` (its case messages are the recipe's:
`NotMenuItemErr`, `ComponentSelfErr`, `CopySelfErr`, ... live in `recipe.proto`). Branch,
restoreport and metric need only `CommonErr`. Pattern changes, and why:

- two shared cases: `UnauthenticatedErr{reason}` (missing / invalid / expired / reused / required
  session; the token stays `auth.unauthenticated`, the one the gate already gave) and
  `NotInPackErr{business_type}` (`business.not_in_pack`);
- three InvalidFieldErr rules: `min_len` (a password shorter than `min` characters),
  `not_before_start` (a range that ends before it starts) and `format` (a time, an address, a
  tunnel token that is not in its format);
- `internal/auth` builds its typed errors by hand (`auth/errors.go`, same shape): `internal/errs`
  imports `internal/auth` for the caller in its log line, so the other way round is a cycle;
- sign-in never says whether an email has an account: a wrong password and an unknown email are
  the same `auth.invalid_credentials`, and a disabled account is said (`auth.account_disabled`)
  only after the right password (Login used to answer "account disabled" before checking the
  password). A locked-out email carries `retry_after_seconds` (`LoginLimiter.RetryAfter`);
- the restore's own failures (`backup.safety_backup_failed` / `restore_failed` /
  `rollback_failed`) are CodeInternal WITH a detail, so the gate lets them through: the owner must
  know which one happened and, for a failed rollback, which "Sebelum pulihkan" backup to restore;
- `internal/metric` keeps the English reason for the log and its tests in a wrapper
  (`requestError`) whose wire form is the typed error only (`metric.bad_request`, field
  `request` / `date_min` / `date_max` / `period`); `metric.not_served` is a NotFound `metric`;
- limits are sent in the unit the screen asks for: a channel's markup and commission and the
  service charge in percent (the wire carries basis points), a logo in MB and megapixels;
- field names follow the token catalog the dialogs already map (`markup`, `commission`,
  `round_to`, `account`, `printer`, `minutes`, `backup_time`, `backup_keep`, `next`, ...);
- prose that had no token got one, each in the old `serverErrorCatalog.ts`: `auth.credentials_required`
  / `invalid_credentials` / `account_disabled` / `too_many_attempts`, `user.role_required` /
  `role_not_in_pack` / `id_required` / `not_found` / `change_password_not_allowed`,
  `settings.update_not_supported` / `updates_disabled` / `update_unreachable` / `up_to_date` /
  `update_download_failed` / `no_previous_version`, `backup.pg_dump_missing`, `print.*`,
  `warehouse.none_configured`, `metric.*`, `branch.*`;
- internal failures that were wrapped as `connect.NewError(CodeInternal, fmt.Errorf(...))` are
  returned as plain errors (the gate hides them the same way).
