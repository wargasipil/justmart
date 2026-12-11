import { create, clone } from "@bufbuild/protobuf";
import { Code } from "@connectrpc/connect";
import type { HttpHandler } from "msw";

import { ExpirySource } from "../../gen/inventory_iface/v1/batch_pb";
import { ManufacturerService } from "../../gen/inventory_iface/v1/manufacturer_pb";
import { ProductService } from "../../gen/inventory_iface/v1/product_pb";
import { SupplierService } from "../../gen/inventory_iface/v1/supplier_pb";
import { UserService } from "../../gen/user_iface/v1/users_pb";
import {
  POStatus,
  PurchaseOrder,
  PurchaseOrderService,
  PurchaseOrderItemSchema,
  PurchaseOrderSchema,
} from "../../gen/purchasing_iface/v1/order_pb";
import {
  PurchasePaymentService,
  SupplierPayment,
  SupplierPaymentSchema,
} from "../../gen/purchasing_iface/v1/payment_pb";
import { FinanceService, AccountStatus } from "../../gen/finance_iface/v1/finance_pb";
import { FIN_ACCOUNTS, SUPPLIER_PAYMENTS, filterAccounts } from "../../routes/dev/financeFixtures";
import {
  type CreateReceiptRequest,
  PurchaseReceipt,
  type ReplaceReceiptRequest,
  PurchaseReceiptService,
  PurchaseReceiptItemSchema,
  PurchaseReceiptSchema,
} from "../../gen/purchasing_iface/v1/receipt_pb";
import {
  PurchaseReturn,
  PurchaseReturnService,
  PurchaseReturnItemSchema,
  PurchaseReturnSchema,
} from "../../gen/purchasing_iface/v1/return_pb";
import {
  CATALOG_BY_ID,
  MANUFACTURERS,
  SUPPLIERS,
  WAREHOUSES,
  dateIn,
} from "../../routes/dev/fixtures";
import {
  PURCHASE_ORDERS,
  PURCHASE_RECEIPTS,
  PURCHASE_RETURNS,
  computePOTotals,
  lineGross,
  lineNetSubtotal,
  poEditable,
} from "../../routes/dev/restockFixtures";
import { STORY_USERS } from "../../routes/dev/storyDecorators";
import { mockRpc, rpcError, plain } from "../../routes/dev/storyMocks";

// The fake shop behind the restock-order stories — one writeable copy of the
// ledger plus the handlers the detail page reads and writes. The states and
// their prose live next door in scenarios/purchaseOrderDetail.tsx; this file is
// only "the server".
//
// WHY THE MOCKS WRITE. The order detail page is a state machine with five
// actions on it, and a canned read makes every one of them look broken: Send
// invalidates the order key, the refetch serves the same DRAFT fixture back,
// and the button the operator just pressed is still there. Writing to a
// per-story store instead means the page behaves — Send moves DRAFT to SENT and
// swaps the action row, Receive lands a delivery and advances the order to
// partially- or fully-received, Pay closes a received order once it is settled,
// Cancel strikes a delivery through and hands the stock back, Edit (Ubah) does
// that and lands the corrected delivery under a new number. Same reasoning as
// the Products story mocking ListProducts as a function of the request, and as
// settingsShop.ts next door.
//
// The server's own rules are mirrored rather than waved through
// (recomputePOStatus, maybeCloseIfPaid, the untouched-lot precondition on a
// cancel, and the editable flag), because the refusals are the interesting half
// of this page: a delivery you cannot cancel is what sends an operator to a
// purchase return instead, and an order that once had a delivery loses its
// Edit button even when a cancel has put it back to SENT.

const DEFAULT_LIMIT = 25;

type Shop = {
  orders: PurchaseOrder[];
  receipts: PurchaseReceipt[];
  returns: PurchaseReturn[];
  payments: SupplierPayment[];
  nextReceiptNo: number;
  nextReturnNo: number;
  nextOrderNo: number;
};

/** A fresh, independently mutable copy of the ledger. */
export function newShop(): Shop {
  return {
    orders: PURCHASE_ORDERS.map((po) => clone(PurchaseOrderSchema, po)),
    receipts: PURCHASE_RECEIPTS.map((r) => clone(PurchaseReceiptSchema, r)),
    returns: PURCHASE_RETURNS.map((r) => clone(PurchaseReturnSchema, r)),
    payments: SUPPLIER_PAYMENTS.map((p) => clone(SupplierPaymentSchema, p)),
    nextReceiptNo: 89,
    nextReturnNo: 4,
    nextOrderNo: 149,
  };
}

const find = (shop: Shop, id: string) => shop.orders.find((po) => po.id === id);

/**
 * An order as the server serves it: with PurchaseOrder.editable filled from the
 * shop's CURRENT receipts (cancelled ones included), so Send turns it on for a
 * never-delivered order and a delivery turns it off for good.
 */
function serve(shop: Shop, po: PurchaseOrder | undefined): PurchaseOrder | undefined {
  if (po) {
    po.editable = poEditable(
      po.status,
      shop.receipts.some((r) => r.purchaseOrderId === po.id),
    );
  }
  return po;
}

/** recomputePOStatus: derived from received vs ordered, and never reopens CLOSED. */
function recomputeStatus(po: PurchaseOrder) {
  if (po.status === POStatus.PO_STATUS_CLOSED) return;
  const anyReceived = po.items.some((it) => it.receivedQty > 0);
  const allReceived = po.items.every((it) => it.receivedQty >= it.orderedQty);
  po.status =
    allReceived && anyReceived
      ? POStatus.PO_STATUS_RECEIVED
      : anyReceived
        ? POStatus.PO_STATUS_PARTIALLY_RECEIVED
        : POStatus.PO_STATUS_SENT;
  po.receivedAt = anyReceived ? po.receivedAt : 0n;
}

/** maybeCloseIfPaid: a RECEIVED order settles into CLOSED once it is paid off. */
function maybeClose(po: PurchaseOrder) {
  if (po.status === POStatus.PO_STATUS_RECEIVED && po.paidAmount >= po.orderedTotal && po.orderedTotal > 0n) {
    po.status = POStatus.PO_STATUS_CLOSED;
    po.closedAt = BigInt(Math.floor(Date.now() / 1000));
  }
}

function settle(po: PurchaseOrder) {
  po.outstanding = po.orderedTotal - po.paidAmount - po.returnedAmount;
}

function orderHandlers(shop: Shop): HttpHandler[] {
  return [
    mockRpc(PurchaseOrderService, "getPurchaseOrder", (req) => ({ order: serve(shop, find(shop, req.id)) })),
    mockRpc(PurchaseOrderService, "sendPurchaseOrder", (req) => {
      const po = find(shop, req.id)!;
      po.status = POStatus.PO_STATUS_SENT;
      po.sentAt = BigInt(Math.floor(Date.now() / 1000));
      return { order: serve(shop, po) };
    }),
    mockRpc(PurchaseOrderService, "voidPurchaseOrder", (req) => {
      const po = find(shop, req.id)!;
      po.status = POStatus.PO_STATUS_VOIDED;
      return { order: serve(shop, po) };
    }),
    // PayPurchase keeps a history row now (date, paying account, note, who),
    // and mirrors the server's refusals: a paid date in the future, an account
    // that is archived, and more than is still owed.
    mockRpc(PurchasePaymentService, "payPurchase", (req) => {
      const now = Math.floor(Date.now() / 1000);
      if (req.paidOn > 0n && Number(req.paidOn) > now + 60) {
        return rpcError(Code.InvalidArgument, "purchasing.paid_on_future");
      }
      if (req.accountId) {
        const acc = FIN_ACCOUNTS.find((a) => a.id === req.accountId);
        if (!acc) return rpcError(Code.NotFound, "finance.account_not_found");
        if (acc.status !== AccountStatus.ACTIVE) return rpcError(Code.FailedPrecondition, "finance.account_archived");
      }
      const po = find(shop, req.purchaseOrderId)!;
      if (req.amount > po.orderedTotal - po.paidAmount - po.returnedAmount) {
        return rpcError(Code.FailedPrecondition, "purchasing.overpay");
      }
      po.paidAmount += req.amount;
      settle(po);
      maybeClose(po);
      shop.payments.push(
        create(SupplierPaymentSchema, {
          id: `pay-new-${shop.payments.length + 1}`,
          purchaseOrderId: po.id,
          amount: req.amount,
          accountId: req.accountId,
          paidAt: req.paidOn > 0n ? req.paidOn : BigInt(now),
          note: req.note,
          userId: STORY_USERS.owner.id,
          createdAt: BigInt(now),
        }),
      );
      return { purchaseOrderId: po.id, paidAmount: po.paidAmount, outstanding: po.outstanding };
    }),
    mockRpc(PurchasePaymentService, "listSupplierPayments", (req) => {
      const rows = shop.payments
        .filter((p) => p.purchaseOrderId === req.purchaseOrderId)
        .sort((a, b) => Number(b.paidAt - a.paidAt) || Number(b.createdAt - a.createdAt));
      const limit = req.limit > 0 ? req.limit : DEFAULT_LIMIT;
      return { payments: rows.slice(req.offset, req.offset + limit), total: rows.length };
    }),
    // The Pay dialog's account picker and the history's account names, over
    // the same Keuangan fixtures the finance stories use.
    mockRpc(FinanceService, "searchAccounts", (req) => ({
      accounts: filterAccounts(FIN_ACCOUNTS, { query: req.query }).slice(0, req.limit || 20),
    })),
    mockRpc(FinanceService, "resolveAccounts", (req) => ({
      accounts: FIN_ACCOUNTS.filter((a) => req.ids.includes(a.id)).map((a) => ({
        id: a.id,
        name: a.name,
        type: a.type,
        status: a.status,
      })),
    })),
  ];
}

/**
 * CreatePurchaseOrder: the create form's submit, writing a real order into the
 * ledger the list and the detail page read.
 *
 * It writes rather than echoing a canned order because the form NAVIGATES to
 * /purchasing/<new id> on success. A canned response would land the story on a
 * detail page for an order that does not exist — the one screen the whole form
 * exists to produce would be the one it cannot show.
 *
 * The request speaks the wire's units, and both conversions matter: ordered_qty
 * arrives in the CHOSEN pack unit and is stored in BASE units, while the line
 * is priced from pack_cost_price (per that chosen unit, exact) with the per-base
 * unit_cost_price derived from it — lineGross, as the server does; a request
 * without a pack price is priced from unit_cost_price per BASE unit. Getting
 * either backwards yields an order whose total is off by the pack factor.
 */
function createOrderHandler(shop: Shop): HttpHandler {
  return mockRpc(PurchaseOrderService, "createPurchaseOrder", (req) => {
    const no = shop.nextOrderNo++;
    const id = `po-new-${no}`;
    const items = req.items.map((line, i) => {
      const product = CATALOG_BY_ID.get(line.productId);
      const unit = product?.units.find((u) => u.id === line.productUnitId) ?? product?.units[0];
      const factor = unit?.factor ?? 1n;
      const baseQty = line.orderedQty * Number(factor);
      const cost = lineGross(line.orderedQty, factor, line.packCostPrice, line.unitCostPrice);
      return create(PurchaseOrderItemSchema, {
        id: `${id}-i${i + 1}`,
        purchaseOrderId: id,
        productId: line.productId,
        productName: product?.name ?? "",
        productSku: product?.sku ?? "",
        orderedQty: baseQty,
        receivedQty: 0,
        unitCostPrice: cost.unitCost,
        packCostPrice: cost.packCost,
        subtotal: lineNetSubtotal(cost.gross, line.orderedQty, line),
        // The pabrik the buyer sourced this line from, carried through exactly
        // as the server does. Dropping it here would make the form look like it
        // discards the field: the line shows a maker, the order it produces
        // shows none, and the lot it becomes at receive would show none either.
        manufacturerId: line.manufacturerId,
        productUnitId: unit?.id ?? "",
        unitName: unit?.name ?? "",
        unitFactor: factor,
        discountType: line.discountType,
        discountValue: line.discountValue,
        discountPerItem: line.discountPerItem,
      });
    });

    const subtotal = items.reduce((sum, it) => sum + it.subtotal, 0n);
    const rate = req.ppnEnabled ? req.ppnRate : 0;
    const { ppnAmount, orderedTotal } = computePOTotals(subtotal, req.cartDiscount, rate);

    const order = create(PurchaseOrderSchema, {
      id,
      poNo: `PO-2026-${String(no).padStart(4, "0")}`,
      supplierId: req.supplierId,
      // A new order always starts as a DRAFT — Send is a separate action on
      // the detail page the form hands off to.
      status: POStatus.PO_STATUS_DRAFT,
      items,
      subtotal,
      cartDiscount: req.cartDiscount,
      ppnEnabled: req.ppnEnabled,
      ppnRate: rate,
      ppnAmount,
      orderedTotal,
      outstanding: orderedTotal,
      invoiceNo: req.invoiceNo,
      invoiceDate: req.invoiceDate,
      dueAt: req.dueAt,
      note: req.note,
      createdAt: BigInt(Math.floor(Date.now() / 1000)),
      warehouseId: WAREHOUSES[0].id,
      warehouseName: WAREHOUSES[0].name,
      createdBy: "user-owner",
    });
    // Newest first, which is the order ListPurchaseOrders returns.
    shop.orders.unshift(order);
    return { order: serve(shop, order) };
  });
}

type ReceiveInput = Pick<CreateReceiptRequest, "purchaseOrderId" | "receivedAt" | "note" | "invoiceNo" | "lines">;

/** CreateReceipt's effect: a new delivery, its lots and the order's received qty. */
function receiveInto(shop: Shop, req: ReceiveInput): PurchaseReceipt {
  const po = find(shop, req.purchaseOrderId)!;
  const no = shop.nextReceiptNo++;
  const receipt = create(PurchaseReceiptSchema, {
    id: `rcv-new-${no}`,
    receiptNo: `RCV-2026-${String(no).padStart(4, "0")}`,
    purchaseOrderId: po.id,
    receivedAt: req.receivedAt || dateIn(0),
    receivedBy: "user-admin",
    invoiceNo: req.invoiceNo,
    note: req.note,
    createdAt: BigInt(Math.floor(Date.now() / 1000)),
    // A brand-new delivery's lots are untouched by definition, so it is
    // always cancellable the moment it lands.
    cancellable: true,
    items: req.lines.map((l, i) => {
      const item = po.items.find((it) => it.id === l.purchaseOrderItemId)!;
      const factor = Number(item.unitFactor) || 1;
      const qty = l.qty * factor;
      item.receivedQty += qty;
      return create(PurchaseReceiptItemSchema, {
        id: `rcv-new-${no}-i${i + 1}`,
        purchaseReceiptId: `rcv-new-${no}`,
        purchaseOrderItemId: item.id,
        productId: item.productId,
        qty,
        unitCostPrice: l.unitCostPrice || item.unitCostPrice,
        batchNumber: l.batchNumber,
        // Like the server: a "does not expire" line stores the placeholder.
        expiryDate: l.expirySource === ExpirySource.NONE ? "2099-12-31" : l.expiryDate,
        // Read back from the lot, like the server: UNSPECIFIED was typed.
        expirySource: l.expirySource || ExpirySource.ENTERED,
        batchId: `rcv-new-${no}-b${i + 1}`,
        productUnitId: item.productUnitId,
        unitName: item.unitName,
        unitFactor: item.unitFactor,
        returnableQty: BigInt(qty),
      });
    }),
  });
  shop.receipts.push(receipt);
  po.receivedAt = receipt.createdAt;
  po.invoiceNo = req.invoiceNo || po.invoiceNo;
  recomputeStatus(po);
  settle(po);
  return receipt;
}

/** CancelReceipt's effect: the delivery struck through and its qty given back. */
function cancelIn(shop: Shop, receipt: PurchaseReceipt, reason: string) {
  const po = find(shop, receipt.purchaseOrderId)!;
  receipt.voidedAt = BigInt(Math.floor(Date.now() / 1000));
  receipt.voidedBy = "user-owner";
  receipt.voidReason = reason;
  receipt.cancellable = false;
  for (const it of receipt.items) {
    const line = po.items.find((l) => l.id === it.purchaseOrderItemId);
    if (line) line.receivedQty = Math.max(0, line.receivedQty - it.qty);
    // The lot is deleted outright, not offset by a compensating movement —
    // so the batch link goes with it.
    it.batchId = "";
    it.returnableQty = 0n;
  }
  recomputeStatus(po);
  settle(po);
}

/**
 * ReplaceReceipt's refusals, checked BEFORE anything is written — the server
 * runs the edit in one transaction, so a refused edit leaves the old delivery
 * exactly as it was. The cancel half's reasons come off the receipt's own
 * precomputed cancel_blocked_reason (the fixtures seed it, as markCancellable
 * does); the receive half's is the qty ceiling: what is still outstanding on the
 * line plus what this delivery brought, which the cancel gives back first.
 */
function replaceRefusal(shop: Shop, receipt: PurchaseReceipt, req: ReplaceReceiptRequest) {
  if (!req.reason.trim()) return rpcError(Code.InvalidArgument, "purchasing.reason_required");
  if (receipt.voidedAt !== 0n) return rpcError(Code.FailedPrecondition, "purchasing.receipt_already_voided");
  if (!receipt.cancellable) return rpcError(Code.FailedPrecondition, receipt.cancelBlockedReason);
  if (req.lines.length === 0) return rpcError(Code.InvalidArgument, "purchasing.lines_required");
  const po = find(shop, receipt.purchaseOrderId)!;
  const asked = new Map<string, number>();
  for (const l of req.lines) {
    const item = po.items.find((it) => it.id === l.purchaseOrderItemId);
    if (!item) return rpcError(Code.InvalidArgument, "purchasing.po_item_not_found");
    asked.set(item.id, (asked.get(item.id) ?? 0) + l.qty * (Number(item.unitFactor) || 1));
  }
  for (const [itemId, qty] of asked) {
    const item = po.items.find((it) => it.id === itemId)!;
    const given = receipt.items
      .filter((it) => it.purchaseOrderItemId === itemId)
      .reduce((sum, it) => sum + it.qty, 0);
    if (qty > item.orderedQty - item.receivedQty + given) {
      return rpcError(Code.FailedPrecondition, "purchasing.receive_exceeds_remaining");
    }
  }
  return undefined;
}

function receiptHandlers(shop: Shop): HttpHandler[] {
  return [
    mockRpc(PurchaseReceiptService, "listReceipts", (req) => {
      const rows = shop.receipts
        .filter((r) => r.purchaseOrderId === req.purchaseOrderId)
        .sort((a, b) => b.receiptNo.localeCompare(a.receiptNo));
      const limit = req.limit > 0 ? req.limit : DEFAULT_LIMIT;
      return { receipts: rows.slice(req.offset, req.offset + limit), total: rows.length };
    }),
    mockRpc(PurchaseReceiptService, "createReceipt", (req) => ({ receipt: receiveInto(shop, req) })),
    mockRpc(PurchaseReceiptService, "cancelReceipt", (req) => {
      const receipt = shop.receipts.find((r) => r.id === req.id)!;
      cancelIn(shop, receipt, req.reason);
      return { receipt };
    }),
    // Edit a delivery: the cancel and the receive above, composed in the
    // server's order — cancel first, so the corrected lines are checked against
    // the qty the old delivery gave back — and linked old → new for the
    // "diganti oleh RCV-…" marker on the struck-through row.
    mockRpc(PurchaseReceiptService, "replaceReceipt", (req) => {
      const old = shop.receipts.find((r) => r.id === req.id)!;
      const refusal = replaceRefusal(shop, old, req);
      if (refusal) return refusal;
      cancelIn(shop, old, req.reason.trim());
      const receipt = receiveInto(shop, { ...req, purchaseOrderId: old.purchaseOrderId });
      old.replacedById = receipt.id;
      old.replacedByNo = receipt.receiptNo;
      return { receipt, replaced: old };
    }),
  ];
}

function returnHandlers(shop: Shop): HttpHandler[] {
  return [
    mockRpc(PurchaseReturnService, "listPurchaseReturns", (req) => {
      const rows = shop.returns.filter((r) => r.purchaseOrderId === req.purchaseOrderId);
      const limit = req.limit > 0 ? req.limit : DEFAULT_LIMIT;
      return { returns: rows.slice(req.offset, req.offset + limit), total: rows.length };
    }),
    mockRpc(PurchaseReturnService, "createPurchaseReturn", (req) => {
      const po = find(shop, req.purchaseOrderId)!;
      const no = shop.nextReturnNo++;
      let refund = 0n;
      const items = req.lines.map((l, i) => {
        const source = shop.receipts
          .flatMap((r) => r.items)
          .find((it) => it.id === l.purchaseReceiptItemId)!;
        const factor = Number(source.unitFactor) || 1;
        const qty = l.qty * factor;
        source.returnableQty -= BigInt(qty);
        const line = po.items.find((it) => it.id === source.purchaseOrderItemId);
        if (line) line.receivedQty = Math.max(0, line.receivedQty - qty);
        refund += BigInt(qty) * source.unitCostPrice;
        return create(PurchaseReturnItemSchema, {
          id: `rtn-new-${no}-i${i + 1}`,
          purchaseReturnId: `rtn-new-${no}`,
          purchaseReceiptItemId: source.id,
          purchaseOrderItemId: source.purchaseOrderItemId,
          productId: source.productId,
          batchId: source.batchId,
          qty,
          unitCostPrice: source.unitCostPrice,
          unitName: source.unitName,
          unitFactor: source.unitFactor,
        });
      });
      const ret = create(PurchaseReturnSchema, {
        id: `rtn-new-${no}`,
        returnNo: `RTN-2026-${String(no).padStart(4, "0")}`,
        purchaseOrderId: po.id,
        warehouseId: WAREHOUSES[0].id,
        returnedAt: req.returnedAt || dateIn(0),
        returnedBy: "user-admin",
        reason: req.reason,
        note: req.note,
        refundAmount: refund,
        createdAt: BigInt(Math.floor(Date.now() / 1000)),
        items,
      });
      shop.returns.push(ret);
      po.returnedAmount += refund;
      recomputeStatus(po);
      settle(po);
      return { purchaseReturn: ret };
    }),
  ];
}

/** The names the page resolves by id: this order's supplier, products and pabrik. */
function refHandlers(shop: Shop): HttpHandler[] {
  return [
    mockRpc(SupplierService, "resolveSuppliers", (req) => ({
      suppliers: SUPPLIERS.filter((s) => req.ids.includes(s.id)),
    })),
    mockRpc(ProductService, "resolveProducts", (req) => {
      const seen = new Map<string, { id: string; name: string; sku: string }>();
      for (const po of shop.orders) {
        for (const it of po.items) {
          if (req.ids.includes(it.productId)) {
            seen.set(it.productId, { id: it.productId, name: it.productName, sku: it.productSku });
          }
        }
      }
      return { products: Array.from(seen.values()) };
    }),
    // The Pabrik column on the ordered lines. Resolve INCLUDES archived rows,
    // like the server: an order placed from a factory the shop has since
    // retired must still print a name rather than blanking its own history.
    mockRpc(ManufacturerService, "resolveManufacturers", (req) => ({
      manufacturers: MANUFACTURERS.filter((m) => req.ids.includes(m.id)).map(plain),
    })),
    // "Dibuat oleh" on the order header. Orders carry STORY_USERS ids
    // (user-owner / user-admin), so the name is one of the shop's own staff.
    mockRpc(UserService, "resolveUsers", (req) => ({
      users: Object.values(STORY_USERS)
        .filter((u) => req.ids.includes(u.id))
        .map((u) => ({ id: u.id, name: u.name, email: u.email, role: u.role })),
    })),
    // The Receive dialog's pre-fill: each product's expiry setting, read off
    // the same catalog every other story renders, so a product's default is
    // the one its own product page shows.
    mockRpc(ProductService, "getProductExpiryDefaults", (req) => ({
      defaults: req.productIds
        .map((id) => CATALOG_BY_ID.get(id))
        .filter((p) => p !== undefined)
        .map((p) => ({
          productId: p.id,
          expiryDefault: p.expiryDefault,
          expiryDefaultMonths: p.expiryDefaultMonths,
          prescriptionRequired: p.prescriptionRequired,
        })),
    })),
  ];
}

/** Everything one order's detail page reads and writes, over a fresh ledger. */
export function shopHandlers(shop = newShop()): HttpHandler[] {
  return [
    ...orderHandlers(shop),
    createOrderHandler(shop),
    ...receiptHandlers(shop),
    ...returnHandlers(shop),
    ...refHandlers(shop),
  ];
}
