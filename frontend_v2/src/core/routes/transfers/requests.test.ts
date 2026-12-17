import { describe, expect, it } from "vitest";

import { TransferRequestStatus } from "@gen/warehouse_iface/v1/transfer_request_pb";

import { addLine, emptyDraft, setQty, type TransferDraft } from "./form";
import {
  buildRequestBody,
  checkRequest,
  chipCounts,
  quicksFor,
  requestActions,
  requestOfQuick,
  shortLines,
  statusLook,
} from "./requests";

const draft = (): TransferDraft => {
  let d = emptyDraft("gudang", "toko");
  d = addLine(d, { productId: "amox", name: "Amoxicillin 500 mg", sku: "AMX", unit: "strip" });
  d = addLine(d, { productId: "ome", name: "Omeprazole 20 mg", sku: "OME", unit: "strip" });
  d = setQty(d, "amox", 30);
  // far more than the source holds: a request may ask for it.
  d = setQty(d, "ome", 9999);
  return { ...d, note: "  isi rak depan  " };
};

describe("saving a request", () => {
  it("checks warehouses, lines and whole quantities, but not stock, and sends product lines @TRANSFER-25", () => {
    expect(checkRequest(draft())).toEqual({});

    expect(checkRequest(emptyDraft())).toEqual({ from: { key: "fromRequired" }, to: { key: "toRequired" }, lines: { key: "noLines" } });
    expect(checkRequest({ ...draft(), to: "gudang" }).to).toEqual({ key: "same" });
    expect(checkRequest(setQty(draft(), "amox", 0)).line).toEqual({ amox: { key: "qty" } });
    expect(checkRequest(setQty(draft(), "amox", null)).line).toEqual({ amox: { key: "qty" } });

    expect(buildRequestBody(draft())).toEqual({
      fromWarehouseId: "gudang",
      toWarehouseId: "toko",
      note: "isi rak depan",
      lines: [
        { productId: "amox", qty: 30 },
        { productId: "ome", qty: 9999 },
      ],
    });
    expect(() => buildRequestBody(emptyDraft())).toThrow();
  });
});

const req = (status: TransferRequestStatus, canApprove: boolean, canCancel: boolean, transferId = "") => ({
  status,
  canApprove,
  canCancel,
  transferId,
});

describe("request chips and actions", () => {
  it("words each status, offers each viewer only their actions, and flags short lines @TRANSFER-26", () => {
    expect(statusLook(TransferRequestStatus.REQUESTED)).toEqual({ key: "requested", tone: "warning" });
    expect(statusLook(TransferRequestStatus.APPROVED)).toEqual({ key: "approved", tone: "passed" });
    expect(statusLook(TransferRequestStatus.REJECTED)).toEqual({ key: "rejected", tone: "failed" });
    expect(statusLook(TransferRequestStatus.CANCELLED)).toEqual({ key: "cancelled", tone: "skipped" });

    // An approver of a waiting request: Setujui + Tolak, no Batalkan.
    expect(requestActions(req(TransferRequestStatus.REQUESTED, true, false))).toEqual({
      approve: true,
      reject: true,
      cancel: false,
      openTransfer: false,
    });
    // Its requester (not an approver): only Batalkan.
    expect(requestActions(req(TransferRequestStatus.REQUESTED, false, true))).toEqual({
      approve: false,
      reject: false,
      cancel: true,
      openTransfer: false,
    });
    // Decided: nothing, except opening the transfer an approval made.
    for (const s of [TransferRequestStatus.REJECTED, TransferRequestStatus.CANCELLED]) {
      expect(requestActions(req(s, true, true))).toEqual({ approve: false, reject: false, cancel: false, openTransfer: false });
    }
    expect(requestActions(req(TransferRequestStatus.APPROVED, true, true, "t1"))).toEqual({
      approve: false,
      reject: false,
      cancel: false,
      openTransfer: true,
    });

    const lines = [
      { productId: "a", qty: 30, available: 80n },
      { productId: "b", qty: 15, available: 8n },
    ];
    expect(shortLines({ status: TransferRequestStatus.REQUESTED, lines }).map((l) => l.productId)).toEqual(["b"]);
    expect(shortLines({ status: TransferRequestStatus.APPROVED, lines })).toEqual([]);

    // Chips: managers start on the transfers, everyone else on the waiting requests.
    expect(quicksFor(true)).toEqual({ items: ["transfers", "approve", "requested", "approved", "rejected", "cancelled"], start: "transfers" });
    expect(quicksFor(false)).toEqual({ items: ["approve", "requested", "approved", "rejected", "cancelled"], start: "requested" });
    expect(requestOfQuick("approve")).toEqual({ status: TransferRequestStatus.UNSPECIFIED, awaitingMyApproval: true });
    expect(requestOfQuick("rejected")).toEqual({ status: TransferRequestStatus.REJECTED, awaitingMyApproval: false });
    expect(chipCounts({ requested: 2, approved: 1, rejected: 0, cancelled: 3, awaitingMyApproval: 1 }, 7)).toEqual({
      transfers: 7,
      approve: 1,
      requested: 2,
      approved: 1,
      rejected: 0,
      cancelled: 3,
    });
  });
});
