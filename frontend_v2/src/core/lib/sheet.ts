import { parseCsv } from "./csv";

// readSheet reads an import file into header names + rows keyed by them, the
// shape parseCsv returns: a CSV, or the FIRST sheet of an Excel workbook
// (.xlsx). Headers are trimmed, lower case, spaces as "_" ("Satuan lain" ->
// "satuan_lain"). No library: an .xlsx is a zip of XML parts, unpacked with
// the browser's own DecompressionStream. Rich text, shared strings, inline
// strings, numbers and booleans are read; formulas give their cached value.
// An Excel DATE is a number of days (a serial); excelDate turns one back into
// YYYY-MM-DD where a column holds dates.

export interface Sheet {
  headers: string[];
  rows: Record<string, string>[];
}

export class SheetError extends Error {}

const normHeader = (h: string) => h.trim().toLowerCase().replace(/\s+/g, "_");

export async function readSheet(file: Blob & { name?: string }): Promise<Sheet> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (isZip(bytes)) return readXlsx(bytes);
  const text = new TextDecoder("utf-8").decode(bytes);
  const parsed = parseCsv(text);
  return { headers: parsed.headers.map(normHeader), rows: parsed.rows.map((r) => renameKeys(r)) };
}

function renameKeys(r: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(r)) out[normHeader(k)] = v;
  return out;
}

const isZip = (b: Uint8Array) => b.length > 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;

// excelDate: an Excel serial day (1 = 1900-01-01, with Excel's 1900 leap-year
// bug, so day 60 does not exist) as YYYY-MM-DD; any other text unchanged.
export function excelDate(value: string): string {
  const v = value.trim();
  if (!/^\d{5}(\.\d+)?$/.test(v)) return value;
  const serial = Math.floor(Number(v));
  if (serial < 20000 || serial > 80000) return value; // 1954..2119: anything else is not a date
  const ms = Date.UTC(1899, 11, 30) + serial * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

// --- zip ---------------------------------------------------------------

interface Entry {
  method: number;
  size: number;
  offset: number;
}

function entries(b: Uint8Array): Map<string, Entry> {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 65_535); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new SheetError("not a zip");
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const out = new Map<string, Entry>();
  const dec = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new SheetError("broken zip");
    const method = dv.getUint16(p + 10, true);
    const size = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const offset = dv.getUint32(p + 42, true);
    out.set(dec.decode(b.subarray(p + 46, p + 46 + nameLen)), { method, size, offset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

async function unzip(b: Uint8Array, all: Map<string, Entry>, name: string): Promise<string | null> {
  const e = all.get(name);
  if (!e) return null;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const start = e.offset + 30 + dv.getUint16(e.offset + 26, true) + dv.getUint16(e.offset + 28, true);
  const data = b.subarray(start, start + e.size);
  if (e.method === 0) return new TextDecoder().decode(data);
  if (e.method !== 8) throw new SheetError(`unsupported zip method ${e.method}`);
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Response(stream).text();
}

// --- xlsx ----------------------------------------------------------------

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
function unescapeXml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") return String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return ENTITIES[e] ?? m;
  });
}

// textOf joins every <t> run of a string item (rich text has several).
function textOf(xml: string): string {
  let out = "";
  for (const m of xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) out += m[1];
  return unescapeXml(out);
}

function attr(attrs: string, name: string): string | undefined {
  return new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attrs)?.[1];
}

// colIndex: "A" -> 0, "Z" -> 25, "AA" -> 26.
export function colIndex(ref: string): number {
  const letters = /^[A-Z]+/i.exec(ref)?.[0].toUpperCase() ?? "";
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

async function firstSheetPath(b: Uint8Array, all: Map<string, Entry>): Promise<string> {
  const wb = await unzip(b, all, "xl/workbook.xml");
  const rels = await unzip(b, all, "xl/_rels/workbook.xml.rels");
  const sheet = wb ? /<sheet\b([^>]*)\/?>/.exec(wb)?.[1] : undefined;
  const rid = sheet ? (attr(sheet, "r:id") ?? attr(sheet, "id")) : undefined;
  if (rid && rels) {
    for (const m of rels.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
      if (attr(m[1], "Id") !== rid) continue;
      const target = attr(m[1], "Target") ?? "";
      return target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`;
    }
  }
  return "xl/worksheets/sheet1.xml";
}

async function readXlsx(b: Uint8Array): Promise<Sheet> {
  const all = entries(b);
  const path = await firstSheetPath(b, all);
  const xml = await unzip(b, all, path);
  if (xml === null) throw new SheetError("no worksheet");
  const sharedXml = await unzip(b, all, "xl/sharedStrings.xml");
  const shared = sharedXml ? [...sharedXml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1])) : [];

  const grid: string[][] = [];
  for (const row of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells: string[] = [];
    let next = 0;
    for (const c of row[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1];
      const body = c[2] ?? "";
      const ref = attr(attrs, "r");
      const col = ref ? colIndex(ref) : next;
      next = col + 1;
      const type = attr(attrs, "t") ?? "n";
      const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
      let value = "";
      if (type === "s") value = v !== undefined ? (shared[Number(v)] ?? "") : "";
      else if (type === "inlineStr") value = textOf(/<is>([\s\S]*?)<\/is>/.exec(body)?.[1] ?? "");
      else if (type === "b") value = v === "1" ? "TRUE" : v === "0" ? "FALSE" : "";
      else if (type === "n" && v !== undefined && v.trim() !== "" && Number.isFinite(Number(v))) value = numberText(Number(v));
      else value = v !== undefined ? unescapeXml(v) : "";
      cells[col] = value;
    }
    grid.push(Array.from(cells, (x) => x ?? ""));
  }
  if (grid.length === 0) return { headers: [], rows: [] };
  const headers = grid[0].map(normHeader);
  const rows: Record<string, string>[] = [];
  for (const cells of grid.slice(1)) {
    if (cells.every((x) => x.trim() === "")) continue;
    const r: Record<string, string> = {};
    headers.forEach((h, i) => {
      if (h) r[h] = (cells[i] ?? "").trim();
    });
    rows.push(r);
  }
  return { headers, rows };
}

// A number the way a person typed it: 3000 not 3000.0000000001 (Excel stores
// binary floats).
function numberText(n: number): string {
  return String(Math.round(n * 1e6) / 1e6);
}
