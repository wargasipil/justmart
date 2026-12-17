import { describe, expect, it } from "vitest";

import { colIndex, excelDate, readSheet } from "./sheet";

// A minimal .xlsx built here, the way Excel lays one out: a zip with the
// workbook, its relationships, shared strings and one worksheet.
async function zip(files: Record<string, string>, deflate: boolean): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = enc.encode(text);
    const data = deflate ? new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer()) : raw;
    const nameBytes = enc.encode(name);
    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(8, deflate ? 8 : 0, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, raw.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    const cen = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cen.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(10, deflate ? 8 : 0, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, raw.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cen.set(nameBytes, 46);
    parts.push(local, data);
    central.push(cen);
    offset += local.length + data.length;
  }
  const cdSize = central.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, central.length, true);
  ev.setUint16(10, central.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  const all = [...parts, ...central, end];
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let p = 0;
  for (const a of all) {
    out.set(a, p);
    p += a.length;
  }
  return out;
}

const workbook = {
  "xl/workbook.xml": `<workbook xmlns:r="r"><sheets><sheet name="Stok" sheetId="1" r:id="rId3"/></sheets></workbook>`,
  "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId3" Target="worksheets/data.xml"/></Relationships>`,
  "xl/sharedStrings.xml": `<sst><si><t>SKU</t></si><si><t>Nama</t></si><si><r><t>Satuan </t></r><r><t>lain</t></r></si><si><t>AQ-001</t></si><si><t>Aqua &amp; Co</t></si><si><t xml:space="preserve">dus:24:48000</t></si><si><t>Harga</t></si><si><t>Kedaluwarsa</t></si></sst>`,
  "xl/worksheets/data.xml": `<worksheet><sheetData>
    <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>6</v></c><c r="E1" t="s"><v>7</v></c></row>
    <row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2" t="s"><v>4</v></c><c r="C2" t="s"><v>5</v></c><c r="D2"><v>3999.9999999999995</v></c><c r="E2" s="1"><v>46477</v></c></row>
    <row r="3"><c r="A3" t="inlineStr"><is><t>MIE-01</t></is></c><c r="D3"><v>3500</v></c></row>
    <row r="4"></row>
  </sheetData></worksheet>`,
};

const asFile = (b: Uint8Array, name: string) => Object.assign(new Blob([b as BlobPart]), { name });

describe("import files", () => {
  for (const deflate of [false, true]) {
    it(`reads the first sheet of an .xlsx (${deflate ? "deflated" : "stored"}) @IMPORT-1`, async () => {
      const sheet = await readSheet(asFile(await zip(workbook, deflate), "stok.xlsx"));
      expect(sheet.headers).toEqual(["sku", "nama", "satuan_lain", "harga", "kedaluwarsa"]);
      expect(sheet.rows).toEqual([
        { sku: "AQ-001", nama: "Aqua & Co", satuan_lain: "dus:24:48000", harga: "4000", kedaluwarsa: "46477" },
        { sku: "MIE-01", nama: "", satuan_lain: "", harga: "3500", kedaluwarsa: "" },
      ]);
      expect(excelDate(sheet.rows[0].kedaluwarsa)).toBe("2027-03-31");
    });
  }

  it("reads a CSV with a BOM and header spaces the same way @IMPORT-1", async () => {
    const csv = "\ufeffSKU,Satuan Lain,Harga\nAQ-001,\"dus:24:48.000\",4.000\n";
    const sheet = await readSheet(asFile(new TextEncoder().encode(csv), "a.csv"));
    expect(sheet.headers).toEqual(["sku", "satuan_lain", "harga"]);
    expect(sheet.rows[0]).toEqual({ sku: "AQ-001", satuan_lain: "dus:24:48.000", harga: "4.000" });
  });

  it("column letters and Excel dates", () => {
    expect(colIndex("A1")).toBe(0);
    expect(colIndex("Z9")).toBe(25);
    expect(colIndex("AB3")).toBe(27);
    expect(excelDate("2027-03-31")).toBe("2027-03-31");
    expect(excelDate("45658")).toBe("2025-01-01");
    expect(excelDate("12")).toBe("12");
  });
});
