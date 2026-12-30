# Riwayat — document history (card HS1, v2.1.0)

Who did what, and when, on a document. One append-only log for every document
people act on: restock orders (Restok / PO), orders (Pesanan / sales) and
supplier returns (Retur ke pemasok). The detail page shows it in a **Riwayat**
tab; Kas & bank's Mutasi shows the matching person in an **Oleh** column.

San's decisions (2026-12-23, skill reference `document-history.md`):
every action a person does is recorded, draft edits included with a short
"what changed"; everyone who can open the document sees its whole history;
history **starts at the update** (no rebuild of old documents: they show
"Riwayat dicatat sejak update v2.1.0"); Mutasi "Oleh" is empty ("—") for
automatic entries from before the update.

## The log: `document_events` (migration 00086)

| column | what |
|---|---|
| `doc_type` | `PURCHASE_ORDER` / `SALE` / `SUPPLIER_RETURN` |
| `doc_id` | the document's id |
| `seq` | 1, 2, 3… per document: orders rows written in one transaction (same `created_at`) |
| `action` | a stable token, e.g. `po.sent` (list below) |
| `actor_id` | the user (NULL = **Sistem**, an automatic step). No FK: a deleted user's rows stay |
| `actor_name`, `actor_role` | a SNAPSHOT of the user's name and role at that moment (renames and deletes never rewrite history) |
| `detail` | JSON facts (amounts, numbers, names, reason, the draft diff), never prose: the screen words it in id or en |

Same migration: `sales.refunded_by` (who refunded, like the other who-fields;
on `Sale.refunded_by`). SQLite's copy has no `REFERENCES` so its Down can drop
the column.

**Rules**
- Written in the **same transaction** as the action ([internal/history](../backend/internal/history/history.go)
  `Record(ctx, tx, …)` takes the actor from the request's auth principal;
  `RecordBy(tx, userID, role, …)` when the actor is not the caller, e.g. an
  event's carried actor; `RecordSystem` for automatic steps). A failed action
  leaves no row.
- Insert-only. Never update or delete a row.
- Read with `history.List(db, docType, docID, limit, offset)`: newest first
  (`created_at DESC, seq DESC`), paged (`common.NormPage`), with the total.

## RPCs (each on its document's service, same roles as opening the document)

- `PurchaseOrderService.ListPurchaseOrderEvents` (OWNER, PHARMACIST)
- `PurchaseReturnService.ListPurchaseReturnEvents` (OWNER, PHARMACIST)
- `SaleService.ListSaleEvents` (as GetSale: a Kasir/Apoteker only their own
  completed sale, plus open orders; WAITER as GetSale)
- `SaleService.RecordReceiptShared{sale_id, channel}`: logs a receipt the
  browser hands out itself (Kirim WA, a browser print) or the phone app
  printed on the device's own Bluetooth printer (channel `BLUETOOTH`, card
  JMF14-S: logged as `sale.receipt_printed` like any print, so the first /
  again count is shared; the Riwayat reads "Struk dicetak lewat Bluetooth").
  A server `PrintReceipt` logs itself.
- `CreatePurchaseOrderRequest.copied_from_id` (Duplikat sends it: "PO dibuat
  dari salinan PO-x"), `VoidPurchaseOrderRequest.reason`.

Message: `history_iface.v1.DocumentEvent{id, action, actor_user_id,
actor_name, actor_role, system, at_unix, detail_json}`.

## Actions

| action | when | detail |
|---|---|---|
| `po.created` | CreatePurchaseOrder | lines, total, copied_from / copied_from_id |
| `po.edited` | UpdatePurchaseOrder, only if something changed | `changes[]` (qty / price / added / removed / discount / field), total_from, total_to |
| `po.sent` | SendPurchaseOrder | supplier, total |
| `po.received` | CreateReceipt | receipt_no, invoice_no, lines[] |
| `po.receipt_cancelled` / `po.receipt_replaced` | CancelReceipt / ReplaceReceipt | receipt_no (old_receipt_no), reason, lines |
| `po.returned` | CreatePurchaseReturn (and a supplier return taken off the bill) | return_no, return_id, value, reason, bill |
| `po.paid` | PayPurchase | amount, account / outside, credit, outstanding |
| `po.closed` | `closeIfSettled` (Sistem) | — |
| `po.voided` | VoidPurchaseOrder | reason |
| `rtn.created` / `rtn.sent` / `rtn.settled` / `rtn.done` / `rtn.cancelled` | supplier return steps | lines, value, po_no; per round: round, money, account, replaced, loss, open_lines; reason |
| `sale.created` | CompleteSale (who pressed Bayar) | total, source, account, change, tenders, channel; Tempo: credit, down_payment, remaining, due_date |
| `sale.payment_received` | ReceiveSalePayment | amount, source, account, remaining, settled |
| `sale.refunded` | RefundSale | items[], count, reason, restocked, amount, paid_back, account |
| `sale.voided` | VoidSale / discard of a draft | reason |
| `sale.receipt_printed` / `sale.receipt_shared` | PrintReceipt, RecordReceiptShared | channel, first |
| `sale.rx_attached` / `sale.rx_detached` | Attach/DetachPrescription (pharmacy) | rx_id, rx_no |
| `sale.table_opened`, `sale.sent`, `sale.item_voided`, `sale.bill_requested`, `sale.table_moved`, `sale.merged`, `sale.split`, `sale.served`, `sale.part_paid` | restaurant (TableService, SendSale, BATAL, MarkServed, PayBillPart) | table, guests, lines, reason, from/to, bills, parts, part/of/amount/method/account |

## Oleh in Kas & bank

- Every outbox event that posts money (sale completed / refunded, Tempo
  payment, supplier payment / refund, shift cash moved / closed) carries
  `actor_id` (the signed-in user); Keuangan stores it in
  `financial_account_entries.actor_id`. Hand entries already did.
  Event-fed entries from before v2.1.0 keep NULL: "—".
- `ListAccountEntries` returns `actor_name` + `actor_role` (the user's
  CURRENT name and role, unlike document history's snapshot) and filters by
  `actor_id`; `ListAccountActors{account_id}` lists the people for the filter.
- frontend_v2 Mutasi: Oleh column between Keterangan and Jumlah, an Oleh
  group in Filter (chip "Oleh: Dewi"), phone rows "time · Name · Role", and
  a CSV download (opens in Excel) of the filtered movements with Oleh. There
  is no PDF of the Mutasi.

## Screens (frontend_v2)

`core/routes/history/`: `model.ts` (event → title / detail / "what changed" /
dot colour; `actorText`), `HistoryPanel.tsx` (desktop table Waktu · dot ·
Kegiatan · Oleh; phone list), `tabs.tsx` (`useDocTab` = `?tab=riwayat`,
`docTabs`, `HistoryTabPanel`), `queries.ts` (`useHistory(kind, id, page)`
under the document's own query root, so refreshing the document refreshes
its history; `useRecordShared`). PoDetailPage and OrderDetailPage wrap their
page in `DetailPage.Tabs` with Rincian | Riwayat (count); the restock status
track stays above. Dot colours: blue made/changed, amber draft edit, green
money or goods in, red refund/void/cancel/return, grey no money. The supplier
return page (RT2) uses `HistoryPanel kind="return"`.

## Adding an action

1. Add the constant in `internal/history/history.go`.
2. Call `history.Record` (or `RecordBy` / `RecordSystem`) inside the action's
   transaction, with JSON facts only.
3. Word it in `frontend_v2/src/core/routes/history/model.ts` + both
   `texts.{id,en}.json` (the vitest HIST-28 lists every action).
4. A unit test that the action writes exactly one row with the right person,
   and an acceptance row in `docs/acceptances/app/history.md`.
