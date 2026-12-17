import { describe, expect, it } from "vitest";

import { MovementType } from "@gen/inventory_iface/v1/stock_pb";

import { transferCsvColumns, transferCsvRow, transfersCsvName } from "../../transfers/csv";
import { movementCsvColumns, movementCsvRow, movementsCsvName } from "./movementsCsv";

const at = (y: number, m: number, d: number, h: number, min: number) => BigInt(Math.floor(new Date(y, m - 1, d, h, min).getTime() / 1000));

describe("movements export", () => {
  it("writes each movement with its type as on screen @EXPORT-4", () => {
    const base = {
      createdAt: at(2026, 12, 15, 14, 5),
      productName: "Paracetamol",
      productSku: "PCT",
      batchNumber: "B01",
      expiryDate: "2027-03-31",
      warehouseName: "Gudang Utama",
      baseUnit: "tablet",
      balanceAfter: 90n,
      userName: "Sari",
      transferId: "",
    };
    const kindName = (k: string) => `kind:${k}`;
    expect(movementCsvRow({ ...base, type: MovementType.SALE, qty: -10, reason: "INV-1" }, kindName)).toEqual({
      time: "2026-12-15 14:05",
      product: "Paracetamol",
      sku: "PCT",
      batch: "B01",
      expiry: "2027-03-31",
      warehouse: "Gudang Utama",
      kind: "kind:sale",
      qty: -10,
      unit: "tablet",
      after: 90,
      user: "Sari",
      note: "INV-1",
    });
    const count = movementCsvRow({ ...base, type: MovementType.ADJUSTMENT, qty: 2, reason: "Stocktake: Opname Desember" }, kindName);
    expect(count.kind).toBe("kind:count");
    expect(count.note).toBe("Opname Desember");
    expect(movementCsvRow({ ...base, type: MovementType.ADJUSTMENT, qty: -1, reason: "Rusak — jatuh" }, kindName).kind).toBe("kind:adjustment");

    const cols = movementCsvColumns((k) => k);
    expect(cols.map((c) => c.key)).toEqual(["time", "product", "sku", "batch", "expiry", "warehouse", "kind", "qty", "unit", "after", "user", "note"]);
    expect(cols.filter((c) => c.text).map((c) => c.key)).toEqual(["sku", "batch"]);
    expect(movementsCsvName("Gudang Utama", new Date(2026, 11, 16))).toBe("mutasi-stok-gudang-utama-2026-12-16.csv");
    expect(movementsCsvName("", new Date(2026, 11, 16))).toBe("mutasi-stok-2026-12-16.csv");
  });
});

describe("transfers export", () => {
  it("writes one line per transfer with what was moved @EXPORT-7", () => {
    const row = transferCsvRow(
      {
        transferNo: "TRF-2026-0007",
        createdAt: at(2026, 12, 14, 8, 0),
        fromWarehouseName: "Gudang Utama",
        toWarehouseName: "Cabang",
        note: "Isi rak",
        createdBy: "u1",
        requestNo: "",
        lines: [
          { productName: "Paracetamol", batchNumber: "B01", qty: 10 },
          { productName: "Amoxicillin", batchNumber: "", qty: 4 },
        ],
      },
      (id) => (id === "u1" ? "Budi" : ""),
    );
    expect(row).toEqual({
      no: "TRF-2026-0007",
      time: "2026-12-14 08:00",
      from: "Gudang Utama",
      to: "Cabang",
      lines: 2,
      qty: 14,
      items: "Paracetamol (B01) × 10; Amoxicillin × 4",
      note: "Isi rak",
      request: "",
      by: "Budi",
    });
    expect(transferCsvColumns((k) => k).map((c) => c.key)).toEqual(["no", "time", "from", "to", "lines", "qty", "items", "note", "request", "by"]);
    expect(transfersCsvName(new Date(2026, 11, 16))).toBe("pindah-stok-2026-12-16.csv");
  });
});
