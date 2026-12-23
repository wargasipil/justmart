# Errors: typed errors, no verbose errors

San's design (2026-12-22, card E1; decisions 1a 2a 3b). The server never sends its own words
to a screen. A refusal the user should understand is a **typed proto message** carrying the
data the screen needs; the screen formats it in the user's language. Anything else leaves the
server as "Terjadi kesalahan (kode A1B2C3)" and the original goes to the server log under
that reference.

E1 built the foundation and migrated the **product** service. Cards E2..E5 migrate the rest on
this pattern (E2 POS/sales, E3 inventory, E4 purchasing/money, E5 the rest + delete
`common.TokenError`). Rows: [docs/acceptances/app/errors.md](acceptances/app/errors.md) (ERR-*).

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
  `max_bytes`, `format`; the text has a variant per rule (below).
- A typed error inside a RESPONSE (an import's per-row result) carries the same messages as
  fields (`ImportProductResult.common_error` / `product_error`) with `message` = the token.

## Go: `internal/errs`

`backend/internal/errs` builds every typed error (code + token + detail) and replaces
`common.TokenError` (which stays only until E5 removes its last caller, then is deleted):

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
  (`unknown` for an empty or unlisted one).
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

## Guard tests (they fail when someone forgets)

- `internal/errs/guard_test.go` `TestGuard_EveryErrorCaseIsTranslated` (ERR-6): walks every
  registered `*Err` wrapper; each case needs a text in BOTH locale files and its placeholders
  must be fields of the case message. `TestGuard_EveryGenPackageImported` makes sure a new gen
  package is blank-imported there.
- `TestGuard_NoVerboseErrorsInMigratedServices` (ERR-7): an AST scan of
  `internal/service/**`: no `connect.NewError(code, errors.New|fmt.Errorf(...))` and no
  `common.TokenError` outside the `notMigrated` allowlist. **Migrating a package = delete its
  line from `notMigrated`**; a listed package that is already clean fails, so the list only
  shrinks. After E5 it is empty and `TokenError` is deleted.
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
