import { POStatus, type PurchaseOrder } from "@gen/purchasing_iface/v1/order_pb";

// A restock order's place in its life (the list's chips, the page's five-step
// track) and the action that moves it on (the row's fast button, the page's
// main button). Pure: the server's PurchaseOrder in, words keys out.

export type StatusKey = "draft" | "sent" | "partial" | "received" | "closed" | "voided";

const KEYS: Partial<Record<POStatus, StatusKey>> = {
  [POStatus.PO_STATUS_DRAFT]: "draft",
  [POStatus.PO_STATUS_SENT]: "sent",
  [POStatus.PO_STATUS_PARTIALLY_RECEIVED]: "partial",
  [POStatus.PO_STATUS_RECEIVED]: "received",
  [POStatus.PO_STATUS_CLOSED]: "closed",
  [POStatus.PO_STATUS_VOIDED]: "voided",
};

export const statusKey = (s: POStatus): StatusKey => KEYS[s] ?? "draft";

export const STATUS_OF: Record<StatusKey, POStatus> = {
  draft: POStatus.PO_STATUS_DRAFT,
  sent: POStatus.PO_STATUS_SENT,
  partial: POStatus.PO_STATUS_PARTIALLY_RECEIVED,
  received: POStatus.PO_STATUS_RECEIVED,
  closed: POStatus.PO_STATUS_CLOSED,
  voided: POStatus.PO_STATUS_VOIDED,
};

// The words for each state are Justmart's own (purchasing.states.*).
export const STATE_WORD: Record<StatusKey, string> = {
  draft: "purchasing.states.draft",
  sent: "purchasing.states.sent",
  partial: "purchasing.states.partiallyReceived",
  received: "purchasing.states.received",
  closed: "purchasing.states.closed",
  voided: "purchasing.states.voided",
};

// The kit's colours per state: draft grey, sent blue, partly received amber,
// received (bill open) green, closed grey, voided red.
const TONES = {
  draft: "pending",
  sent: "info",
  partial: "warning",
  received: "passed",
  closed: "skipped",
  voided: "failed",
} as const;
export const statusTone = (k: StatusKey) => TONES[k];

// Quick is a list chip: "Perlu tindakan" first, "Semua" (every state, so a
// search finds an order whatever its state), then one per state.
export type Quick = "action" | "all" | StatusKey;
export const QUICKS: readonly Quick[] = ["action", "all", "draft", "sent", "partial", "received", "closed", "voided"];

// requestOfQuick is the ListPurchaseOrders / summary filter a chip asks for.
export function requestOfQuick(q: Quick): { status: POStatus; needsAction: boolean } {
  if (q === "action") return { status: POStatus.PO_STATUS_UNSPECIFIED, needsAction: true };
  if (q === "all") return { status: POStatus.PO_STATUS_UNSPECIFIED, needsAction: false };
  return { status: STATUS_OF[q], needsAction: false };
}

export interface ChipCounts {
  statusCounts: readonly { status: POStatus; count: bigint }[];
  needsActionCount: bigint;
}

// chipCounts turns the summary's counts into one number per chip.
export function chipCounts(c: ChipCounts | undefined): Record<Quick, number> {
  const out = Object.fromEntries(QUICKS.map((q) => [q, 0])) as Record<Quick, number>;
  if (!c) return out;
  for (const s of c.statusCounts) {
    out[statusKey(s.status)] += Number(s.count);
    out.all += Number(s.count);
  }
  out.action = Number(c.needsActionCount);
  return out;
}

// owedOf is what is still to pay: the server's outstanding (total - paid -
// returned), never below 0 (a negative one is the supplier's credit).
export const owedOf = (o: PurchaseOrder): bigint => (o.outstanding > 0n ? o.outstanding : 0n);

// The ordered / received amounts in BASE units (what the server keeps). A
// Tutup PO's short_qty is no longer expected (card BF2).
export const orderedQty = (o: PurchaseOrder) => o.items.reduce((s, it) => s + it.orderedQty - it.shortQty, 0);
export const receivedQty = (o: PurchaseOrder) => o.items.reduce((s, it) => s + Math.min(it.receivedQty, it.orderedQty - it.shortQty), 0);

// needsAction mirrors the server's "Perlu tindakan": a draft, goods to come,
// or received and still owed.
export function needsAction(o: PurchaseOrder): boolean {
  const k = statusKey(o.status);
  return k === "draft" || k === "sent" || k === "partial" || (k === "received" && o.outstanding > 0n);
}

// NextAction moves an order on: send a draft, receive the goods (the rest of
// them once part came), pay what is owed.
export type NextAction = "send" | "receive" | "receiveRest" | "pay";

export function nextAction(o: PurchaseOrder): NextAction | null {
  const k = statusKey(o.status);
  if (k === "draft") return "send";
  if (k === "sent") return "receive";
  if (k === "partial") return "receiveRest";
  if (k === "received" && owedOf(o) > 0n) return "pay";
  return null;
}

// Pay is open on any order with money owed that is not a draft or voided
// (PayPurchase refuses those); a partly received order can be paid early.
export const canPay = (o: PurchaseOrder) => {
  const k = statusKey(o.status);
  return k !== "draft" && k !== "voided" && owedOf(o) > 0n;
};

// Only a draft or a sent order can be cancelled (VoidPurchaseOrder).
export const canCancel = (o: PurchaseOrder) => {
  const k = statusKey(o.status);
  return k === "draft" || k === "sent";
};

// Goods go back once some came in.
export const canReturn = (o: PurchaseOrder) => {
  const k = statusKey(o.status);
  return k === "partial" || k === "received" || k === "closed";
};

// Edit: the server's own answer (a draft, or a sent order no goods ever
// came in on).
export const canEdit = (o: PurchaseOrder) => o.editable;

export type StepKey = "draft" | "sent" | "received" | "paid" | "closed";
export type StepState = "done" | "current" | "todo";
export interface Step {
  key: StepKey;
  state: StepState;
}
export const STEP_KEYS: readonly StepKey[] = ["draft", "sent", "received", "paid", "closed"];

// stepsOf: a step is done once the order got past it (sent, everything
// received, paid in full, closed); the first one not done is current.
export function stepsOf(o: PurchaseOrder): Step[] {
  const k = statusKey(o.status);
  const sent = k !== "draft";
  const done: Record<StepKey, boolean> = {
    draft: sent,
    sent,
    received: k === "received" || k === "closed",
    paid: o.orderedTotal > 0n && owedOf(o) === 0n && k !== "draft" && k !== "sent",
    closed: k === "closed",
  };
  const current = STEP_KEYS.find((s) => !done[s]);
  return STEP_KEYS.map((key) => ({ key, state: done[key] ? "done" : key === current ? "current" : "todo" }));
}

// lateDays is how many days the bill is past its due day (0 when not late or
// nothing is owed). Days are shop-local YYYY-MM-DD.
export function lateDays(o: PurchaseOrder, todayIso: string): number {
  if (!o.dueAt || owedOf(o) === 0n || statusKey(o.status) === "voided") return 0;
  const day = (iso: string) => {
    const [y, m, d] = iso.split("-").map(Number);
    return Date.UTC(y!, m! - 1, d!) / 86_400_000;
  };
  return Math.max(0, Math.round(day(todayIso) - day(o.dueAt)));
}
