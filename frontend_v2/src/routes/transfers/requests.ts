import { type TransferRequest, TransferRequestStatus } from "@gen/warehouse_iface/v1/transfer_request_pb";

import type { FieldError, TransferDraft, TransferErrors } from "./form";

// Transfer REQUESTS (permintaan pindah stok) as plain data: what the form
// checks and sends when it saves a request instead of moving stock, the
// Pindah stok list's chips, and what a request's page offers its viewer.
// Tested in requests.test.ts (@TRANSFER-25, @TRANSFER-26).

// checkRequest is the form's check for "Simpan sebagai permintaan": both
// warehouses, two different ones, at least one line, whole quantities from 1.
// No stock cap: the source may have the goods by the time someone approves,
// and the server checks stock then.
export function checkRequest(d: TransferDraft): TransferErrors {
  const e: TransferErrors = {};
  if (!d.from) e.from = { key: "fromRequired" };
  if (!d.to) e.to = { key: "toRequired" };
  else if (d.to === d.from) e.to = { key: "same" };
  if (d.lines.length === 0) e.lines = { key: "noLines" };
  const line: Record<string, FieldError> = {};
  for (const l of d.lines) {
    if (l.qty === null || !Number.isInteger(l.qty) || l.qty < 1) line[l.productId] = { key: "qty" };
  }
  if (Object.keys(line).length > 0) e.line = line;
  return e;
}

export interface RequestBody {
  fromWarehouseId: string;
  toWarehouseId: string;
  note: string;
  lines: { productId: string; qty: number }[];
}

// buildRequestBody turns a checked draft into CreateTransferRequest's body:
// one (product, quantity) line per product; the lots are picked at approval.
export function buildRequestBody(d: TransferDraft): RequestBody {
  if (!d.from || !d.to) throw new Error("transfer request: warehouses missing");
  return {
    fromWarehouseId: d.from,
    toWarehouseId: d.to,
    note: d.note.trim(),
    lines: d.lines.map((l) => ({ productId: l.productId, qty: l.qty ?? 0 })),
  };
}

// The list's quick chips: finished transfers (managers only, ListTransfers is
// theirs), the waiting requests the viewer may decide, then one per status.
export const QUICKS = ["transfers", "approve", "requested", "approved", "rejected", "cancelled"] as const;
export type Quick = (typeof QUICKS)[number];

export const isQuick = (v: string | null): v is Quick => !!v && (QUICKS as readonly string[]).includes(v);

// quicksFor is the chips a viewer gets; managers start on the transfers,
// everyone else on the waiting requests.
export function quicksFor(manager: boolean): { items: readonly Quick[]; start: Quick } {
  return manager ? { items: QUICKS, start: "transfers" } : { items: QUICKS.filter((q) => q !== "transfers"), start: "requested" };
}

// requestOfQuick is ListTransferRequests' status / awaiting filter for a chip.
export function requestOfQuick(q: Quick): { status: TransferRequestStatus; awaitingMyApproval: boolean } {
  switch (q) {
    case "approve":
      return { status: TransferRequestStatus.UNSPECIFIED, awaitingMyApproval: true };
    case "requested":
      return { status: TransferRequestStatus.REQUESTED, awaitingMyApproval: false };
    case "approved":
      return { status: TransferRequestStatus.APPROVED, awaitingMyApproval: false };
    case "rejected":
      return { status: TransferRequestStatus.REJECTED, awaitingMyApproval: false };
    case "cancelled":
      return { status: TransferRequestStatus.CANCELLED, awaitingMyApproval: false };
    default:
      return { status: TransferRequestStatus.UNSPECIFIED, awaitingMyApproval: false };
  }
}

export interface RequestCounts {
  requested: number;
  approved: number;
  rejected: number;
  cancelled: number;
  awaitingMyApproval: number;
}

// chipCounts puts the summary's figures (and the transfers' total) on the chips.
export function chipCounts(s: RequestCounts | undefined, transfers: number | undefined): Partial<Record<Quick, number>> {
  return {
    transfers,
    approve: s?.awaitingMyApproval,
    requested: s?.requested,
    approved: s?.approved,
    rejected: s?.rejected,
    cancelled: s?.cancelled,
  };
}

export type Tone = "warning" | "passed" | "failed" | "skipped";

// statusLook is a request status's chip: its word (v2.transfers.req.status.*)
// and its StatusBadge tone.
export function statusLook(s: TransferRequestStatus): { key: string; tone: Tone } {
  switch (s) {
    case TransferRequestStatus.APPROVED:
      return { key: "approved", tone: "passed" };
    case TransferRequestStatus.REJECTED:
      return { key: "rejected", tone: "failed" };
    case TransferRequestStatus.CANCELLED:
      return { key: "cancelled", tone: "skipped" };
    default:
      return { key: "requested", tone: "warning" };
  }
}

type Decidable = Pick<TransferRequest, "status" | "canApprove" | "canCancel" | "transferId">;

// requestActions is what a request's page offers its viewer: Setujui (solid)
// and Tolak to whoever may decide (a member of the source, owner/admin),
// Batalkan to its requester, all only while it waits; once approved, the
// transfer it made.
export function requestActions(r: Decidable): { approve: boolean; reject: boolean; cancel: boolean; openTransfer: boolean } {
  const waiting = r.status === TransferRequestStatus.REQUESTED;
  return {
    approve: waiting && r.canApprove,
    reject: waiting && r.canApprove,
    cancel: waiting && r.canCancel,
    openTransfer: r.status === TransferRequestStatus.APPROVED && !!r.transferId,
  };
}

// shortLines are the lines of a waiting request the source cannot cover now
// (approval would be refused until stock arrives or the request is rejected).
export function shortLines<L extends { productId: string; qty: number; available: bigint }>(
  r: { status: TransferRequestStatus; lines: readonly L[] },
): L[] {
  if (r.status !== TransferRequestStatus.REQUESTED) return [];
  return r.lines.filter((l) => BigInt(l.qty) > l.available);
}
