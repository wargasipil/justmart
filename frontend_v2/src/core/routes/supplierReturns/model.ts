import type { MessageInitShape } from "@bufbuild/protobuf";

import {
  type CreateSupplierReturnRequestSchema,
  type PurchaseReturn,
  type PurchaseReturnItem,
  ReturnMoneyForm,
  ReturnReason,
  ReturnSettleKind,
  type SettleSupplierReturnRequestSchema,
  SupplierReturnStatus,
} from "@gen/purchasing_iface/v1/return_pb";

// Retur ke pemasok (card RT2): the pure rules behind the screens, so vitest
// can pin them. Quantities are BASE units, money whole rupiah.

// ---- Status, the list's chips and hints ----

export type StatusKey = "prepared" | "sent" | "done" | "cancelled";
export type Quick = "action" | StatusKey | "all";
export const QUICKS: readonly Quick[] = ["action", "prepared", "sent", "done", "cancelled", "all"];
export const isQuick = (v: string | null): v is Quick => !!v && (QUICKS as readonly string[]).includes(v);

// A return still open this many days after it was sent turns red (S4 = a).
export const OVERDUE_DAYS = 14;

export function statusKey(s: SupplierReturnStatus): StatusKey {
  switch (s) {
    case SupplierReturnStatus.SENT:
      return "sent";
    case SupplierReturnStatus.DONE:
      return "done";
    case SupplierReturnStatus.CANCELLED:
      return "cancelled";
    default:
      return "prepared";
  }
}

export const quickStatuses = (q: Quick): SupplierReturnStatus[] =>
  q === "prepared"
    ? [SupplierReturnStatus.PREPARED]
    : q === "sent"
      ? [SupplierReturnStatus.SENT]
      : q === "done"
        ? [SupplierReturnStatus.DONE]
        : q === "cancelled"
          ? [SupplierReturnStatus.CANCELLED]
          : [];

export type Tone = "info" | "warning" | "failed" | "passed" | "skipped";

// RetLike is what the list and the document read of a return.
export type RetLike = Pick<PurchaseReturn, "status" | "overdue" | "daysSinceSent" | "lineCount" | "openLineCount">;

// statusView: the badge of a return. Dikirim is amber, red once overdue
// ("Dikirim · 17 hari"), "Dikirim · 1/3" once some lines are settled.
export function statusView(r: RetLike): {
  key: StatusKey;
  tone: Tone;
  word: "prepared" | "sent" | "sentPart" | "sentDays" | "done" | "cancelled";
  done: number;
  all: number;
  days: number;
} {
  const key = statusKey(r.status);
  const done = r.lineCount - r.openLineCount;
  const base = { key, done, all: r.lineCount, days: r.daysSinceSent };
  if (key === "sent") {
    if (r.overdue) return { ...base, tone: "failed", word: "sentDays" };
    if (done > 0) return { ...base, tone: "warning", word: "sentPart" };
    return { ...base, tone: "warning", word: "sent" };
  }
  if (key === "done") return { ...base, tone: "passed", word: "done" };
  if (key === "cancelled") return { ...base, tone: "skipped", word: "cancelled" };
  return { ...base, tone: "info", word: "prepared" };
}

// What the document's buttons may do.
export const canSend = (r: Pick<PurchaseReturn, "status">) => r.status === SupplierReturnStatus.PREPARED;

// sendDayError: why a Kirim date (YYYY-MM-DD) cannot be used, null when it
// can (card RF1). Never after today; never on or before the day the books
// are closed through (closedThrough "" = books open), where the server
// refuses it too (Tutup buku).
export function sendDayError(day: string, today: string, closedThrough: string): "future" | "closed" | null {
  if (day > today) return "future";
  if (closedThrough && day <= closedThrough) return "closed";
  return null;
}

// noStartText: what the empty Retur ke pemasok page says. Opened from a
// restock order ("Retur barang") with nothing left to send back, it says so
// for that order; opened with no lots at all, it points at the Batch page.
export function noStartText(poId: string, poNo: string): { key: "noStartPo" | "noStart"; back: "po" | "batches"; no?: string } {
  return poId ? { key: "noStartPo", back: "po", no: poNo || "PO" } : { key: "noStart", back: "batches" };
}
export const canCancel = canSend;
export const canSettle = (r: Pick<PurchaseReturn, "status" | "openLineCount">) => r.status === SupplierReturnStatus.SENT && r.openLineCount > 0;

// trackSteps: Disiapkan -> Dikirim -> Selesai n/m (a cancelled return:
// Disiapkan -> Batal).
export type StepState = "done" | "current" | "todo";
export function trackSteps(
  r: Pick<PurchaseReturn, "status" | "lineCount" | "openLineCount">,
): { key: "prepared" | "sent" | "done" | "cancelled"; state: StepState }[] {
  const k = statusKey(r.status);
  if (k === "cancelled")
    return [
      { key: "prepared", state: "done" },
      { key: "cancelled", state: "current" },
    ];
  return [
    { key: "prepared", state: k === "prepared" ? "current" : "done" },
    { key: "sent", state: k === "prepared" ? "todo" : "done" },
    {
      key: "done",
      state: k === "done" ? "done" : k === "sent" ? "current" : "todo",
    },
  ];
}

// ---- The create form (S2) ----

export interface UnitLike {
  id: string;
  name: string;
  factor: bigint;
  isBase: boolean;
  active?: boolean;
}

export interface FormLine {
  batchId: string;
  productId: string;
  productName: string;
  sku: string;
  batchNumber: string;
  expiry: string; // YYYY-MM-DD, "" or the no-expiry day
  supplierId: string; // "" = none
  free: number; // base units free on the lot (stock - held)
  unitCost: bigint; // per base unit
  units: UnitLike[];
  unitId: string; // the chosen unit ("" = base)
  qty: string; // in the chosen unit
  reason: ReturnReason;
  note: string;
  receiptItemId: string; // the order line it came on ("" = none)
}

export interface ReturnForm {
  supplierId: string;
  warehouseId: string;
  returnedAt: string; // YYYY-MM-DD
  note: string;
  poId: string;
  lines: FormLine[];
}

export interface BatchLike {
  id: string;
  productId: string;
  supplierId: string;
  batchNumber: string;
  expiryDate: string;
  costPrice: bigint;
  currentQuantity: bigint;
  heldQty: bigint;
  units: readonly UnitLike[];
}

export const freeOf = (b: Pick<BatchLike, "currentQuantity" | "heldQty">) => Math.max(0, Number(b.currentQuantity - b.heldQty));

const activeUnits = (units: readonly UnitLike[]): UnitLike[] => {
  const list = units.filter((u) => u.active !== false && u.factor > 0n);
  return [...list].sort((a, b) => Number(a.factor - b.factor));
};

// lineOf starts a line on a lot: everything free on it, in the biggest unit
// that holds at least one whole pack ("2 box" of a lot with 2 box + 4 strip);
// an expired lot's reason starts on Kedaluwarsa, any other has none yet.
export function lineOf(b: BatchLike, names: { productName: string; sku: string }, today: string, receiptItemId = ""): FormLine {
  const units = activeUnits(b.units);
  const free = freeOf(b);
  const fit = [...units].reverse().find((u) => Number(u.factor) <= free) ?? units.find((u) => u.isBase) ?? units[0];
  const factor = fit ? Number(fit.factor) : 1;
  const qty = fit ? Math.floor(free / factor) : free;
  const expired = !!b.expiryDate && b.expiryDate < today && !b.expiryDate.startsWith("9999");
  return {
    batchId: b.id,
    productId: b.productId,
    productName: names.productName,
    sku: names.sku,
    batchNumber: b.batchNumber,
    expiry: b.expiryDate,
    supplierId: b.supplierId,
    free,
    unitCost: b.costPrice,
    units,
    unitId: fit && !fit.isBase ? fit.id : "",
    qty: qty > 0 ? String(qty) : "",
    reason: expired ? ReturnReason.EXPIRED : ReturnReason.UNSPECIFIED,
    note: "",
    receiptItemId,
  };
}

export function factorOf(l: Pick<FormLine, "units" | "unitId">): number {
  if (!l.unitId) return 1;
  const u = l.units.find((x) => x.id === l.unitId);
  return u ? Number(u.factor) : 1;
}

export const lineBase = (l: FormLine) => (Number(l.qty) || 0) * factorOf(l);
export const lineValue = (l: FormLine) => BigInt(lineBase(l)) * l.unitCost;
export const formValue = (f: ReturnForm) => f.lines.reduce((s, l) => s + lineValue(l), 0n);

// stockText: a base quantity as packs + rest ("2 box + 4 strip"), biggest
// unit first; the base unit name for the rest.
export function stockText(qty: number, units: readonly UnitLike[], fmt: (n: number) => string = String): string {
  const list = activeUnits(units).reverse();
  const base = list.find((u) => u.isBase) ?? list[list.length - 1];
  if (!base || list.length < 2) return `${fmt(qty)}${base ? ` ${base.name}` : ""}`;
  const parts: string[] = [];
  let left = qty;
  for (const u of list) {
    const f = Number(u.factor);
    if (u.isBase || f <= 0) continue;
    const n = Math.floor(left / f);
    if (n > 0) {
      parts.push(`${fmt(n)} ${u.name}`);
      left -= n * f;
    }
  }
  if (left > 0 || parts.length === 0) parts.push(`${fmt(left)} ${base.name}`);
  return parts.join(" + ");
}

// The suppliers of picked lots (S2 = b: one supplier per return).
export type SupplierPick = { kind: "one"; supplierId: string } | { kind: "none" } | { kind: "many"; count: number };
export function supplierOf(lots: readonly { supplierId: string }[]): SupplierPick {
  const ids = new Set(lots.map((l) => l.supplierId).filter(Boolean));
  if (ids.size > 1) return { kind: "many", count: ids.size };
  if (ids.size === 1) return { kind: "one", supplierId: [...ids][0]! };
  return { kind: "none" };
}

// fitsSupplier: may this lot join a return of that supplier? Lots of no
// supplier join any.
export const fitsSupplier = (lotSupplier: string, supplierId: string) => !lotSupplier || !supplierId || lotSupplier === supplierId;

export function addLine(f: ReturnForm, l: FormLine): ReturnForm {
  if (f.lines.some((x) => x.batchId === l.batchId)) return f;
  return {
    ...f,
    supplierId: f.supplierId || l.supplierId,
    lines: [...f.lines, l],
  };
}

export const removeLine = (f: ReturnForm, batchId: string): ReturnForm => ({
  ...f,
  lines: f.lines.filter((l) => l.batchId !== batchId),
});
export const setLine = (f: ReturnForm, batchId: string, c: Partial<FormLine>): ReturnForm => ({
  ...f,
  lines: f.lines.map((l) => (l.batchId === batchId ? { ...l, ...c } : l)),
});

export interface LineErrors {
  qty?: "required" | "max";
  reason?: boolean;
}
export interface FormErrors {
  none?: boolean;
  supplier?: boolean;
  lines: Record<string, LineErrors>;
}

export function checkForm(f: ReturnForm): FormErrors {
  const e: FormErrors = { lines: {} };
  if (f.lines.length === 0) e.none = true;
  if (!f.supplierId) e.supplier = true;
  for (const l of f.lines) {
    const le: LineErrors = {};
    const base = lineBase(l);
    if (base <= 0) le.qty = "required";
    else if (base > l.free) le.qty = "max";
    if (l.reason === ReturnReason.UNSPECIFIED) le.reason = true;
    if (le.qty || le.reason) e.lines[l.batchId] = le;
  }
  return e;
}

export const hasErrors = (e: FormErrors) => !!e.none || !!e.supplier || Object.keys(e.lines).length > 0;

// maxInUnit: the most of a lot in the chosen unit (whole packs).
export const maxInUnit = (l: FormLine) => Math.floor(l.free / factorOf(l));

export function createRequestOf(f: ReturnForm): MessageInitShape<typeof CreateSupplierReturnRequestSchema> {
  return {
    supplierId: f.supplierId,
    warehouseId: f.warehouseId,
    returnedAt: f.returnedAt,
    note: f.note.trim(),
    purchaseOrderId: f.poId,
    lines: f.lines.map((l) => ({
      batchId: l.batchId,
      qty: Number(l.qty) || 0,
      productUnitId: l.unitId,
      reason: l.reason,
      note: l.note.trim(),
      purchaseReceiptItemId: l.receiptItemId,
    })),
  };
}

// ---- Selesaikan (S3) ----

export type Choice = "later" | "replace" | "money";

export interface SettleLine {
  itemId: string;
  choice: Choice;
  // money: what the supplier agreed (null = not typed)
  agreed: number | null;
  // replace: another product ("" = the same), its unit, qty, new lot, value
  productId: string;
  productName: string;
  productUnits: UnitLike[];
  unitId: string;
  qty: string;
  batchNumber: string;
  expiry: string; // YYYY-MM-DD
  value: number | null; // another product's agreed value
}

export interface SettleState {
  lines: SettleLine[];
  moneyForm: ReturnMoneyForm;
  accountId: string;
  poId: string;
  day: string;
  note: string;
}

export type ItemLike = Pick<
  PurchaseReturnItem,
  "id" | "productId" | "qty" | "unitCostPrice" | "valueAmount" | "settleKind" | "unitName" | "unitFactor"
>;

export const isOpen = (it: Pick<PurchaseReturnItem, "settleKind">) => it.settleKind === ReturnSettleKind.UNSPECIFIED;

export function startSettle(items: readonly ItemLike[], day: string): SettleState {
  return {
    lines: items.filter(isOpen).map((it) => ({
      itemId: it.id,
      choice: "later",
      agreed: null,
      productId: "",
      productName: "",
      productUnits: [],
      unitId: "",
      qty: "",
      batchNumber: "",
      expiry: "",
      value: null,
    })),
    moneyForm: ReturnMoneyForm.UNSPECIFIED,
    accountId: "",
    poId: "",
    day,
    note: "",
  };
}

// PICKING: "Ganti" was pressed on the replacement product and none is
// picked yet.
export const PICKING = "__pick";

const sameProduct = (l: SettleLine, it: ItemLike) => !l.productId || l.productId === it.productId;

// replacedBase: the replacement's base qty, in the unit picked from the
// replacement product's units (productUnits; unit "" = base).
export function replacedBase(l: SettleLine, _it?: ItemLike): number {
  const f = l.unitId ? Number(l.productUnits.find((u) => u.id === l.unitId)?.factor ?? 1n) : 1;
  return (Number(l.qty) || 0) * f;
}

// lineOutcome: what a line settles as this round: the value it is settled
// for and the gap (Kerugian retur). Same product: value = base qty x the
// line's cost (at most its value); another product or money: what was typed.
export function lineOutcome(l: SettleLine, it: ItemLike): { settled: bigint; loss: bigint; money: bigint; replaced: bigint } {
  const value = it.valueAmount;
  const zero = { settled: 0n, loss: 0n, money: 0n, replaced: 0n };
  if (l.choice === "money") {
    const m = BigInt(Math.max(0, Math.round(l.agreed ?? 0)));
    const settled = m > value ? value : m;
    return { settled, loss: value - settled, money: settled, replaced: 0n };
  }
  if (l.choice === "replace") {
    let r: bigint;
    if (sameProduct(l, it)) r = BigInt(replacedBase(l, it)) * it.unitCostPrice;
    else r = BigInt(Math.max(0, Math.round(l.value ?? 0)));
    if (r > value) r = value;
    return { settled: r, loss: value - r, money: 0n, replaced: r };
  }
  return zero;
}

export function settleTotals(s: SettleState, items: readonly ItemLike[]) {
  const byId = new Map(items.map((i) => [i.id, i]));
  let money = 0n;
  let replaced = 0n;
  let loss = 0n;
  let closing = 0;
  for (const l of s.lines) {
    const it = byId.get(l.itemId);
    if (!it || l.choice === "later") continue;
    const o = lineOutcome(l, it);
    money += o.money;
    replaced += o.replaced;
    loss += o.loss;
    closing++;
  }
  return {
    money,
    replaced,
    loss,
    closing,
    allClosed: closing > 0 && closing === s.lines.length,
  };
}

export interface SettleLineErrors {
  agreed?: "required" | "max";
  qty?: "required" | "max";
  product?: boolean;
  value?: "required" | "max";
  expiry?: boolean;
}
export interface SettleErrors {
  nothing?: boolean;
  moneyForm?: boolean;
  account?: boolean;
  po?: boolean;
  lines: Record<string, SettleLineErrors>;
}

const validDay = (d: string) => !d || /^\d{4}-\d{2}-\d{2}$/.test(d);

export function checkSettle(s: SettleState, items: readonly ItemLike[]): SettleErrors {
  const e: SettleErrors = { lines: {} };
  const byId = new Map(items.map((i) => [i.id, i]));
  let any = false;
  let anyMoney = false;
  for (const l of s.lines) {
    const it = byId.get(l.itemId);
    if (!it || l.choice === "later") continue;
    any = true;
    const le: SettleLineErrors = {};
    if (l.choice === "money") {
      anyMoney = true;
      if (l.agreed === null || l.agreed < 0) le.agreed = "required";
      else if (BigInt(Math.round(l.agreed)) > it.valueAmount) le.agreed = "max";
    } else {
      const base = replacedBase(l, it);
      if (l.productId === PICKING) le.product = true;
      if (base <= 0) le.qty = "required";
      else if (sameProduct(l, it) && base > it.qty) le.qty = "max";
      if (!sameProduct(l, it)) {
        if (l.value === null || l.value <= 0) le.value = "required";
        else if (BigInt(Math.round(l.value)) > it.valueAmount) le.value = "max";
      }
      if (!validDay(l.expiry)) le.expiry = true;
    }
    if (Object.keys(le).length) e.lines[l.itemId] = le;
  }
  if (!any) e.nothing = true;
  if (anyMoney) {
    if (s.moneyForm === ReturnMoneyForm.UNSPECIFIED) e.moneyForm = true;
    else if (s.moneyForm === ReturnMoneyForm.REFUND && !s.accountId) e.account = true;
    else if (s.moneyForm === ReturnMoneyForm.BILL && !s.poId) e.po = true;
  }
  return e;
}

export const hasSettleErrors = (e: SettleErrors) => !!e.nothing || !!e.moneyForm || !!e.account || !!e.po || Object.keys(e.lines).length > 0;

export function settleRequestOf(
  id: string,
  s: SettleState,
  items: readonly ItemLike[],
  settledOn: bigint,
): MessageInitShape<typeof SettleSupplierReturnRequestSchema> {
  const byId = new Map(items.map((i) => [i.id, i]));
  const lines = s.lines
    .filter((l) => l.choice !== "later" && byId.has(l.itemId))
    .map((l) => {
      const it = byId.get(l.itemId)!;
      if (l.choice === "money") {
        return {
          itemId: l.itemId,
          kind: ReturnSettleKind.MONEY,
          valueAmount: BigInt(Math.round(l.agreed ?? 0)),
        };
      }
      const same = sameProduct(l, it);
      return {
        itemId: l.itemId,
        kind: ReturnSettleKind.REPLACE,
        replacementProductId: same ? "" : l.productId,
        qty: Number(l.qty) || 0,
        productUnitId: l.unitId,
        batchNumber: l.batchNumber.trim(),
        expiryDate: l.expiry,
        valueAmount: same ? 0n : BigInt(Math.round(l.value ?? 0)),
      };
    });
  const anyMoney = lines.some((l) => l.kind === ReturnSettleKind.MONEY);
  return {
    id,
    lines,
    moneyForm: anyMoney ? s.moneyForm : ReturnMoneyForm.UNSPECIFIED,
    accountId: anyMoney && s.moneyForm === ReturnMoneyForm.REFUND ? s.accountId : "",
    purchaseOrderId: anyMoney && s.moneyForm === ReturnMoneyForm.BILL ? s.poId : "",
    settledOn,
    note: s.note.trim(),
  };
}

// expiryFromPack reads a pack-style expiry ("11/2028", "1128", "112028") as
// the last day of that month; "" when it cannot be read.
export function expiryFromPack(text: string): string {
  const d = text.replace(/\D/g, "");
  let m: number;
  let y: number;
  if (d.length === 4) {
    m = +d.slice(0, 2);
    y = 2000 + +d.slice(2);
  } else if (d.length === 6) {
    m = +d.slice(0, 2);
    y = +d.slice(2);
  } else return "";
  if (m < 1 || m > 12 || y < 2000) return "";
  const last = new Date(y, m, 0).getDate();
  return `${y}-${String(m).padStart(2, "0")}-${String(last).padStart(2, "0")}`;
}

// ---- Bayar with the supplier's credit (S5) ----

// creditPlan: how a payment splits between the supplier's credit and an
// account. The credit is on by default and starts at min(credit, bill); the
// rest of the bill comes from the account.
export function creditMax(balance: bigint | number, outstanding: bigint | number): number {
  return Math.max(0, Math.min(Number(balance), Number(outstanding)));
}

export interface PayPlan {
  credit: number;
  fromAccount: number;
  total: number;
}

export function payPlan(useCredit: boolean, credit: number | null, fromAccount: number | null): PayPlan {
  const c = useCredit ? Math.max(0, credit ?? 0) : 0;
  const a = Math.max(0, fromAccount ?? 0);
  return { credit: c, fromAccount: a, total: c + a };
}

// startPay: the dialog's first numbers for a bill: as much credit as may be
// used, the rest from the account.
export function startPay(balance: bigint | number, outstanding: bigint | number): { useCredit: boolean; credit: number; fromAccount: number } {
  const c = creditMax(balance, outstanding);
  return { useCredit: c > 0, credit: c, fromAccount: Number(outstanding) - c };
}
