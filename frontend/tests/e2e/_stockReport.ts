import type { APIRequestContext } from "@playwright/test";

import { call, type Figures, rpc, show, TIME_GROUPS, zero } from "./_saleReport";
import { expect } from "./_helpers";

// Shared by the stock-report specs (Analytics revamp: Ready stock, `metrics/stock/ready`, served by
// StockAnalyticService from the event-fed stock report tables). Everything goes over Connect JSON against the real
// binary: there is no analytics screen yet. Every test builds its own WAREHOUSE (the figures are scoped to the
// caller's active warehouse, sent as X-Warehouse-Id), so its figures are exact whatever else the database holds.

export const STOCK_ANALYTIC = "inventory_iface.v1.StockAnalyticService";
export const READY = "metrics/stock/ready";
export const READY_FIELDS = ["units", "value", "ongoing", "expiringUnits", "expiringValue"] as const;
export const FOLD_TIMEOUT = 15_000;

/** A Ready stock figure set; omitted fields are 0. */
export function ready(f: Partial<Record<(typeof READY_FIELDS)[number], number>> = {}): Figures {
  return { ...zero(READY_FIELDS), ...f };
}

function toFigures(raw: unknown): Figures {
  const o = (raw ?? {}) as Record<string, unknown>;
  const out: Figures = {};
  for (const f of READY_FIELDS) out[f] = Number(o[f] ?? 0);
  return out;
}

export type ReadyAnswer = { summary?: Figures; items?: Record<string, Figures>; case: string };

export async function readyData(
  request: APIRequestContext,
  token: string,
  warehouseId: string,
  q: { group: string; filters: unknown[]; keys?: unknown },
): Promise<{ answer: ReadyAnswer; asOf: number; body: Record<string, unknown> }> {
  const body: Record<string, unknown> = { groupBy: q.group, filters: q.filters, metricIds: [READY] };
  if (q.keys !== undefined) body.keys = q.keys;
  const r = await rpc(request, token, `${STOCK_ANALYTIC}/MetricData`, body, warehouseId);
  expect(r.code, `stock MetricData ${JSON.stringify(body)}: ${r.message}`).toBe("ok");
  const datas = (r.body.metricDatas ?? []) as Array<Record<string, unknown>>;
  expect(datas.length, "one answer for the one asked metric").toBe(1);
  const cases = Object.keys(datas[0]);
  expect(cases.length, `one oneof case: ${JSON.stringify(datas[0])}`).toBe(1);
  const c = cases[0];
  const answer: ReadyAnswer = { case: c };
  if (c === "readyStockSummary") {
    answer.summary = toFigures(datas[0][c]);
  } else {
    expect(c, "a by-key answer").toBe("readyStockByKey");
    const items: Record<string, Figures> = {};
    const raw = ((datas[0][c] ?? {}) as { items?: Record<string, unknown> }).items ?? {};
    for (const [k, v] of Object.entries(raw)) items[k] = toFigures(v);
    answer.items = items;
  }
  return { answer, asOf: Number(r.body.asOfUnix ?? 0), body: r.body };
}

/** The headline (SUMMARY) of Ready stock over the filters. */
export async function readySummary(
  request: APIRequestContext,
  token: string,
  warehouseId: string,
  filters: unknown[],
): Promise<Figures> {
  const d = await readyData(request, token, warehouseId, { group: "GROUP_TYPE_SUMMARY", filters });
  expect(d.answer.case, "SUMMARY answers readyStockSummary").toBe("readyStockSummary");
  return d.answer.summary!;
}

/** Ready stock rows for the given keys; asserts every asked key came back (never missing) and nothing else did. */
export async function readyRows(
  request: APIRequestContext,
  token: string,
  warehouseId: string,
  group: string,
  filters: unknown[],
  keys: string[],
): Promise<Record<string, Figures>> {
  const isTime = TIME_GROUPS.includes(group);
  const d = await readyData(request, token, warehouseId, {
    group,
    filters,
    keys: isTime ? { days: { days: keys } } : { ids: { ids: keys } },
  });
  const items = d.answer.items;
  expect(items, `Ready stock ${group} answers by key`).toBeDefined();
  expect(Object.keys(items!).sort(), `Ready stock ${group}: every asked key comes back, and only those`).toEqual(
    [...keys].sort(),
  );
  return items!;
}

export async function readySearch(
  request: APIRequestContext,
  token: string,
  warehouseId: string,
  q: { group: string; filters: unknown[]; field: string; asc?: boolean; offset?: number; limit?: number },
): Promise<{ keys: string[]; hasNext: boolean }> {
  const body = {
    groupBy: q.group,
    filters: q.filters,
    sort: { metricId: READY, field: q.field, sortType: q.asc ? "SORT_TYPE_ASC" : "SORT_TYPE_DESC" },
    page: { offset: q.offset ?? 0, limit: q.limit ?? 25 },
  };
  const r = await rpc(request, token, `${STOCK_ANALYTIC}/MetricSearch`, body, warehouseId);
  expect(r.code, `stock MetricSearch ${JSON.stringify(body)}: ${r.message}`).toBe("ok");
  const k = (r.body.keys ?? {}) as { ids?: { ids?: string[] }; days?: { days?: string[] } };
  const isTime = TIME_GROUPS.includes(q.group);
  if (isTime) expect(k.ids, `${q.group} keys are days`).toBeUndefined();
  else expect(k.days, `${q.group} keys are ids`).toBeUndefined();
  return { keys: isTime ? (k.days?.days ?? []) : (k.ids?.ids ?? []), hasNext: Boolean(r.body.hasNext) };
}

export function expectReady(actual: Figures | undefined, expected: Figures, what: string) {
  expect(actual, `${what}: ${show(actual)} vs expected ${show(expected)}`).toEqual(expected);
}

/** Poll the headline until it equals expected (the bus folds a change within about a second); returns the wait. */
export async function waitReady(
  request: APIRequestContext,
  token: string,
  warehouseId: string,
  filters: unknown[],
  expected: Figures,
  what: string,
): Promise<number> {
  const t0 = Date.now();
  await expect
    .poll(() => readySummary(request, token, warehouseId, filters), {
      message: `${what}: Ready stock headline reaches ${show(expected)}`,
      timeout: FOLD_TIMEOUT,
    })
    .toEqual(expected);
  return Date.now() - t0;
}

// ---- seeding through the real RPCs --------------------------------------------------------------

export async function createProduct(
  request: APIRequestContext,
  token: string,
  sku: string,
  name: string,
  price: number,
  units?: Array<{ name: string; factor: number; sellPrice: number }>,
): Promise<{ id: string; units: Array<{ id: string; name: string }> }> {
  const r = await call<{ product: { id: string; units?: Array<{ id: string; name: string }> } }>(
    request,
    token,
    "inventory_iface.v1.ProductService/CreateProduct",
    {
      sku,
      name,
      unit: "pcs",
      unitPrice: String(price),
      ...(units
        ? {
            units: units.map((u) => ({
              name: u.name,
              factor: String(u.factor),
              sellPrice: String(u.sellPrice),
              sellable: true,
              purchasable: true,
              active: true,
            })),
          }
        : {}),
    },
  );
  return { id: r.product.id, units: r.product.units ?? [] };
}

/** A lot of qty units at cost each into warehouseId (CreateBatch: one PURCHASE movement); returns the batch id. */
export async function addLot(
  request: APIRequestContext,
  token: string,
  warehouseId: string,
  productId: string,
  batchNumber: string,
  cost: number,
  qty: number,
  expiryDate = "2099-12-31",
): Promise<string> {
  const r = await call<{ batch: { id: string } }>(
    request,
    token,
    "inventory_iface.v1.BatchService/CreateBatch",
    { productId, batchNumber, expiryDate, costPrice: String(cost), initialQuantity: String(qty) },
    warehouseId,
  );
  return r.batch.id;
}

export async function getBatch(request: APIRequestContext, token: string, id: string, warehouseId?: string) {
  const r = await call<{ batch: { id: string; batchNumber?: string; expiryDate?: string; costPrice?: string; currentQuantity?: string } }>(
    request,
    token,
    "inventory_iface.v1.BatchService/GetBatch",
    { id },
    warehouseId,
  );
  return r.batch;
}

/** UpdateBatch is a full replace: carries the lot's own number and expiry, changes the cost. */
export async function setLotCost(request: APIRequestContext, token: string, id: string, cost: number) {
  const b = await getBatch(request, token, id);
  await call(request, token, "inventory_iface.v1.BatchService/UpdateBatch", {
    id,
    batchNumber: b.batchNumber ?? "",
    expiryDate: b.expiryDate ?? "",
    costPrice: String(cost),
  });
  const after = await getBatch(request, token, id);
  expect(Number(after.costPrice ?? 0), "UpdateBatch stored the new cost").toBe(cost);
  expect(after.batchNumber ?? "", "UpdateBatch kept the lot number").toBe(b.batchNumber ?? "");
}

export async function createSupplier(request: APIRequestContext, token: string, code: string, name: string): Promise<string> {
  const r = await call<{ supplier: { id: string } }>(request, token, "inventory_iface.v1.SupplierService/CreateSupplier", {
    code,
    name,
  });
  return r.supplier.id;
}

type PoJson = { id: string; status?: string; items?: Array<{ id: string; productId: string; orderedQty?: number; receivedQty?: number }> };
export type PoLine = { productId: string; qty: number; cost: number; unitId?: string; packCost?: number };

function poItems(lines: PoLine[]) {
  return lines.map((l) =>
    l.unitId
      ? { productId: l.productId, orderedQty: l.qty, productUnitId: l.unitId, packCostPrice: String(l.packCost ?? 0) }
      : { productId: l.productId, orderedQty: l.qty, unitCostPrice: String(l.cost) },
  );
}

/** A DRAFT purchase order in warehouseId (the PO's warehouse is the caller's active one). */
export async function createPO(
  request: APIRequestContext,
  token: string,
  warehouseId: string,
  supplierId: string,
  lines: PoLine[],
): Promise<PoJson> {
  const r = await call<{ order: PoJson }>(
    request,
    token,
    "purchasing_iface.v1.PurchaseOrderService/CreatePurchaseOrder",
    { supplierId, items: poItems(lines) },
    warehouseId,
  );
  expect(r.order.status, "a new order is a DRAFT").toBe("PO_STATUS_DRAFT");
  return r.order;
}

export async function updatePO(request: APIRequestContext, token: string, id: string, lines: PoLine[]): Promise<PoJson> {
  const r = await call<{ order: PoJson }>(request, token, "purchasing_iface.v1.PurchaseOrderService/UpdatePurchaseOrder", {
    id,
    items: poItems(lines),
  });
  return r.order;
}

export async function sendPO(request: APIRequestContext, token: string, id: string) {
  const r = await call<{ order: PoJson }>(request, token, "purchasing_iface.v1.PurchaseOrderService/SendPurchaseOrder", { id });
  expect(r.order.status).toBe("PO_STATUS_SENT");
}

export async function voidPO(request: APIRequestContext, token: string, id: string) {
  const r = await call<{ order: PoJson }>(request, token, "purchasing_iface.v1.PurchaseOrderService/VoidPurchaseOrder", { id });
  expect(r.order.status).toBe("PO_STATUS_VOIDED");
}

export async function getPO(request: APIRequestContext, token: string, id: string): Promise<PoJson> {
  const r = await call<{ order: PoJson }>(request, token, "purchasing_iface.v1.PurchaseOrderService/GetPurchaseOrder", { id });
  return r.order;
}

/** Receive lines of a PO; returns the receipt id and, per line, the lot it created. */
export async function receive(
  request: APIRequestContext,
  token: string,
  poId: string,
  lines: Array<{ itemId: string; qty: number; batchNumber: string; expiryDate?: string }>,
): Promise<{ id: string; batchIds: string[]; itemIds: string[] }> {
  const r = await call<{ receipt: { id: string; items?: Array<{ id: string; batchId?: string }> } }>(
    request,
    token,
    "purchasing_iface.v1.PurchaseReceiptService/CreateReceipt",
    {
      purchaseOrderId: poId,
      lines: lines.map((l) => ({
        purchaseOrderItemId: l.itemId,
        qty: l.qty,
        batchNumber: l.batchNumber,
        expiryDate: l.expiryDate ?? "2099-12-31",
      })),
    },
  );
  return {
    id: r.receipt.id,
    batchIds: (r.receipt.items ?? []).map((i) => String(i.batchId ?? "")),
    itemIds: (r.receipt.items ?? []).map((i) => i.id),
  };
}

export async function cancelReceipt(request: APIRequestContext, token: string, receiptId: string) {
  await call(request, token, "purchasing_iface.v1.PurchaseReceiptService/CancelReceipt", {
    id: receiptId,
    reason: "stock report e2e",
  });
}

export async function transfer(
  request: APIRequestContext,
  token: string,
  fromWarehouseId: string,
  toWarehouseId: string,
  lines: Array<{ batchId: string; qty: number }>,
) {
  await call(
    request,
    token,
    "warehouse_iface.v1.StockTransferService/CreateTransfer",
    { fromWarehouseId, toWarehouseId, note: "stock report e2e", lines },
    fromWarehouseId,
  );
}

/** RecordMovement (ADJUSTMENT or WRITE_OFF) of signed qty in warehouseId. */
export async function recordMovement(
  request: APIRequestContext,
  token: string,
  warehouseId: string,
  batchId: string,
  qty: number,
  type: "MOVEMENT_TYPE_WRITE_OFF" | "MOVEMENT_TYPE_ADJUSTMENT",
) {
  await call(
    request,
    token,
    "inventory_iface.v1.StockMovementService/RecordMovement",
    { batchId, qty, type, reason: "stock report e2e" },
    warehouseId,
  );
}
