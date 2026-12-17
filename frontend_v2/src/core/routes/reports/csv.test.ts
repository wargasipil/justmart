import { describe, expect, it } from "vitest";

import { calkSheet, csvOf, sheetOf, type SheetTexts } from "./csv";
import { balanceSheetModel } from "./models/balanceSheet";
import { calkModel } from "./models/calk";
import { balancedBalance, cols, idLabels, labels, sampleSettings, sampleStatements } from "./models/testing";
import id from "./texts.id.json";

const texts: SheetTexts = {
  company: "Apotek Sehat",
  title: "Laporan Posisi Keuangan",
  period: "Per 31 Desember 2026",
  inRupiah: "dalam Rupiah",
  labelHeading: "Pos",
  changeHeading: "Perubahan",
  checkLabel: "Selisih aset − (liabilitas + ekuitas)",
  footer: [id.notes.sakEmkm],
};

const firstCell = (row: { cells: { value: string | number | null }[] }) => row.cells[0]?.value;

describe("Excel rows", () => {
  it("start with the shop, the title and the period in Rupiah, and end with the SAK EMKM line @RPT-23", () => {
    const sheet = sheetOf(balanceSheetModel(labels, cols([balancedBalance()])), texts);
    expect(sheet.rows.slice(0, 3).map(firstCell)).toEqual(["Apotek Sehat", "Laporan Posisi Keuangan", "Per 31 Desember 2026 · dalam Rupiah"]);
    const last = sheet.rows[sheet.rows.length - 1];
    expect(firstCell(last)).toBe("Disusun mengikuti format SAK EMKM; tinjau bersama akuntan sebelum dipakai resmi.");
    // The check line is still there, above the footer.
    expect(sheet.rows.some((r) => r.kind === "check")).toBe(true);
    const csv = csvOf(sheet);
    expect(csv.split("\r\n")[2]).toBe("Per 31 Desember 2026 · dalam Rupiah");
    expect(csv.endsWith("Disusun mengikuti format SAK EMKM; tinjau bersama akuntan sebelum dipakai resmi.")).toBe(true);
  });

  it("export the CaLK with the same heading, every note and the footer @RPT-23", () => {
    const notes = calkModel(idLabels, { statements: sampleStatements(), settings: sampleSettings(), company: "Apotek Sehat", period: "Desember 2026", lang: "id" });
    const sheet = calkSheet(notes, { ...texts, title: "Catatan atas Laporan Keuangan", period: "Untuk bulan Desember 2026" });
    expect(sheet.rows.slice(0, 3).map(firstCell)).toEqual(["Apotek Sehat", "Catatan atas Laporan Keuangan", "Untuk bulan Desember 2026 · dalam Rupiah"]);
    expect(sheet.rows.filter((r) => r.kind === "section").map(firstCell)).toHaveLength(14);
    expect(firstCell(sheet.rows[sheet.rows.length - 1])).toBe(id.notes.sakEmkm);
  });
});
