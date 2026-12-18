import { describe, expect, it } from "vitest";

import { ExpirySource } from "@gen/inventory_iface/v1/batch_pb";
import { MovementType } from "@gen/inventory_iface/v1/stock_pb";

import { deliveryLines } from "../routes/purchasing/model/doc";
import { movementCsvRow } from "../routes/stock/model/movementsCsv";
import { expiryLevel } from "../routes/stock/model/expiry";
import { expiryText } from "../routes/transfers/format";
import { hasNoExpiry, isNoExpiryDay, shownExpiry } from "./expiry";

// The no-expiry placeholder (2099-12-31, backend common.NoExpiryDate) is never
// shown as a date, whether the message carries the lot's expiry source or
// only its date.
describe("no-expiry placeholder @STOCK-23", () => {
  it("is recognised by the source or by the date alone", () => {
    expect(isNoExpiryDay("2099-12-31")).toBe(true);
    expect(isNoExpiryDay("2099-12-31T00:00:00Z")).toBe(true);
    expect(isNoExpiryDay("2027-03-31")).toBe(false);
    expect(hasNoExpiry({ expiryDate: "2099-12-31" })).toBe(true);
    expect(hasNoExpiry({ expiryDate: "2099-12-31", expirySource: ExpirySource.ENTERED })).toBe(true);
    expect(hasNoExpiry({ expiryDate: "", expirySource: ExpirySource.NONE })).toBe(true);
    expect(hasNoExpiry({ expiryDate: "2027-03-31", expirySource: ExpirySource.ENTERED })).toBe(false);
    expect(shownExpiry("2099-12-31")).toBe("");
    expect(shownExpiry("")).toBe("");
    expect(shownExpiry("2027-03-31")).toBe("2027-03-31");
  });

  it("is never printed as a date on the screens and files that list lots", () => {
    // Mutasi stok CSV: an empty expiry cell.
    const mv = movementCsvRow(
      {
        createdAt: 1n,
        productName: "Sapu",
        productSku: "SP",
        batchNumber: "B1",
        expiryDate: "2099-12-31",
        warehouseName: "Gudang Utama",
        baseUnit: "pcs",
        balanceAfter: 1n,
        userName: "Sari",
        transferId: "",
        type: MovementType.SALE,
        qty: -1,
        reason: "",
      },
      (k) => k,
    );
    expect(mv.expiry).toBe("");
    // A restock delivery typed in as 31/12/2099 (source ENTERED).
    const lines = deliveryLines(
      [{ id: "i1", productId: "p1", productName: "Sapu", productSku: "SP" } as never],
      [
        {
          id: "r1",
          purchaseOrderItemId: "i1",
          productId: "p1",
          qty: 2,
          unitName: "pcs",
          unitFactor: 1n,
          batchNumber: "B1",
          expiryDate: "2099-12-31",
          expirySource: ExpirySource.ENTERED,
        },
      ],
    );
    expect(lines[0]!.expiry).toBe("");
    // Transfers and the Batch badges.
    expect(expiryText("2099-12-31", "id", "Tidak kedaluwarsa")).toBe("Tidak kedaluwarsa");
    expect(expiryLevel("2099-12-31", isNoExpiryDay("2099-12-31"))).toBe("none");
  });
});
