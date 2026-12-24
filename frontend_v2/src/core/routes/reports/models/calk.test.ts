import { describe, expect, it } from "vitest";

import { calkModel, noteLine, noteTotal } from "./calk";
import { NOTE } from "./notes";
import { idLabels, sampleSettings, sampleStatements } from "./testing";

const input = (settings = sampleSettings()) => ({
  statements: sampleStatements(),
  settings,
  company: "Apotek Sehat",
  period: "Desember 2026",
  lang: "id" as const,
});

describe("calkModel", () => {
  it("numbers the notes 1 to 15 in the statements' order @RPT-22", () => {
    const notes = calkModel(idLabels, input());
    // 15 Piutang pemasok came with supplier returns (card RT1), after the
    // original 14 so older printed notes keep their numbers.
    expect(notes.map((n) => n.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
    expect(notes.map((n) => n.id)).toEqual(Object.keys(NOTE));
    expect(notes[2].title).toBe("Kas dan setara kas");
  });

  it("writes note 1 from the shop's name, address and NPWP, or the owner's own text @RPT-22", () => {
    const template = calkModel(idLabels, input())[0];
    expect(template.paragraphs).toEqual([
      "Laporan keuangan ini adalah laporan keuangan Apotek Sehat untuk periode Desember 2026, disajikan dalam Rupiah.",
      "Alamat usaha: Jl. Merdeka 1, Bandung.",
      "NPWP: 01.234.567.8-901.000.",
    ]);
    const bare = calkModel(idLabels, input(sampleSettings({ address: "", npwp: "" })))[0];
    expect(bare.paragraphs).toHaveLength(1);
    const own = calkModel(idLabels, input(sampleSettings({ calkGeneral: "Usaha perorangan milik Budi.\n\nBerdiri sejak 2020." })))[0];
    expect(own.paragraphs).toEqual(["Usaha perorangan milik Budi.", "Berdiri sejak 2020."]);
  });

  it("states the accounting policies: SAK EMKM, accrual, historical cost, FEFO, straight line and the PPh rate @RPT-22", () => {
    const text = calkModel(idLabels, input())[1].paragraphs.join(" ");
    for (const words of ["SAK EMKM", "akrual", "biaya historis", "FEFO", "garis lurus", "PP 55/2022", "0,5%"]) expect(text).toContain(words);
    expect(text).toContain("Rp 500.000.000");
    const off = calkModel(idLabels, input(sampleSettings({ pphFinalEnabled: false })))[1].paragraphs.join(" ");
    expect(off).toContain("tidak diterapkan");
    expect(off).not.toContain("0,5%");
  });

  it("makes every numbered note add up to its statement line @RPT-22", () => {
    const res = sampleStatements();
    const notes = calkModel(idLabels, input());
    const numbered = notes.filter((n) => n.n >= NOTE.cash);
    expect(numbered).toHaveLength(13);
    for (const n of numbered) {
      expect({ note: n.n, total: noteTotal(n) }).toEqual({ note: n.n, total: noteLine(res, n.id) });
    }
    // Aset tetap: cost and accumulated depreciation match the balance sheet too.
    const fixed = notes.find((n) => n.id === "fixedAssets")!;
    expect(fixed.total!.values).toEqual([12_000_000, -2_000_000, 10_000_000]);
  });

  it("says when a note has nothing in it", () => {
    const res = sampleStatements();
    res.notes!.advancesBySupplier = [];
    res.balance!.supplierAdvances = 0n;
    const advances = calkModel(idLabels, { ...input(), statements: res }).find((n) => n.id === "advances")!;
    expect(advances.rows).toEqual([]);
    expect(advances.paragraphs).toEqual(["Tidak ada uang muka pembelian pada akhir periode."]);
    expect(noteTotal(advances)).toBe(0);
  });
});
