import type { TFunction } from "i18next";

import { downloadCsv } from "../../../lib/csv";
import type { Sheet } from "../../../lib/sheet";

// The product import's file rules, ported from the old ImportProductsDialog:
// the headers (and their Indonesian aliases), the required columns, the
// optional pack units cell ("name:factor:price;..."), the template. The rows
// are then checked by the SERVER (ImportProducts dry_run), which decides new /
// update / unchanged / skipped exactly as the real import will.

export const ALIASES = {
  sku: ["sku"],
  name: ["name", "nama"],
  unit: ["unit", "satuan"],
  unitPrice: ["unit_price", "price", "unitprice", "harga", "harga_jual"],
  prescriptionRequired: ["prescription_required", "rx", "resep", "prescription"],
  units: ["units", "packs", "satuan_lain", "kemasan"],
} as const;
type Field = keyof typeof ALIASES;
const REQUIRED: readonly Field[] = ["sku", "name", "unit", "unitPrice"];
const TRUTHY = new Set(["1", "true", "yes", "ya", "y", "x", "wajib"]);

// Whole rupiah: thousands separators allowed.
const toDigits = (s: string) => s.replace(/[.,\s]/g, "");

export interface ParsedUnit {
  name: string;
  factor: number;
  sellPrice: number;
}

export interface ParsedRow {
  row: number; // the file's line (the header is line 1)
  sku: string;
  name: string;
  unit: string;
  unitPrice: number;
  prescriptionRequired: boolean;
  units: ParsedUnit[];
  raw: Record<string, string>;
  error?: string;
}

export type ParseResult =
  | { kind: "rows"; rows: ParsedRow[]; prescriptionColumn: boolean }
  | { kind: "missing"; columns: string[] };

function header(headers: string[], field: Field): string | null {
  return ALIASES[field].find((a) => headers.includes(a)) ?? null;
}

// Mirrors the backend's unit rules: a name, a whole factor > 1, a price >= 0.
function parseUnits(cell: string, t: TFunction): { units: ParsedUnit[]; error?: string } {
  const out: ParsedUnit[] = [];
  for (const entry of cell.split(";").map((s) => s.trim()).filter(Boolean)) {
    const parts = entry.split(":");
    if (parts.length !== 3 || !parts[0].trim()) return { units: [], error: t("v2.products.imp.errUnitFormat") };
    const name = parts[0].trim();
    const factor = toDigits(parts[1]);
    const price = toDigits(parts[2]);
    if (!/^\d+$/.test(factor) || Number(factor) <= 1) return { units: [], error: t("v2.products.imp.errUnitFactor", { name }) };
    if (!/^\d+$/.test(price)) return { units: [], error: t("v2.products.imp.errUnitPrice", { name }) };
    out.push({ name, factor: Number(factor), sellPrice: Number(price) });
  }
  return { units: out };
}

// parseProducts reads a file's rows. `rx`: the shop sells prescription
// medicine (pharmacy pack); elsewhere a prescription column is ignored.
export function parseProducts(sheet: Sheet, t: TFunction, rx: boolean): ParseResult {
  const map = Object.fromEntries((Object.keys(ALIASES) as Field[]).map((f) => [f, header(sheet.headers, f)])) as Record<
    Field,
    string | null
  >;
  const missing = REQUIRED.filter((f) => !map[f]);
  if (missing.length > 0) return { kind: "missing", columns: missing.map((f) => ALIASES[f][0]) };
  const get = (r: Record<string, string>, f: Field) => (map[f] ? (r[map[f]] ?? "").trim() : "");
  const rows = sheet.rows.map((r, i): ParsedRow => {
    const sku = get(r, "sku");
    const name = get(r, "name");
    const unit = get(r, "unit");
    const digits = toDigits(get(r, "unitPrice"));
    const { units, error: unitsError } = parseUnits(get(r, "units"), t);
    let error: string | undefined;
    if (!sku || !name || !unit) error = t("v2.products.imp.errRequired");
    else if (!/^\d+$/.test(digits)) error = t("v2.products.imp.errPrice");
    else error = unitsError;
    return {
      row: i + 2,
      sku,
      name,
      unit,
      unitPrice: digits === "" || !/^\d+$/.test(digits) ? 0 : Number(digits),
      prescriptionRequired: rx && TRUTHY.has(get(r, "prescriptionRequired").toLowerCase()),
      units,
      raw: r,
      error,
    };
  });
  return { kind: "rows", rows, prescriptionColumn: rx && map.prescriptionRequired !== null };
}

// The template, in the shop's own goods: medicine for a pharmacy (with the
// prescription column), everyday retail goods otherwise (no such column).
export function templateRows(rx: boolean): Record<string, string | number>[] {
  if (rx) {
    return [
      { sku: "AMX-500", nama: "Amoxicillin 500 mg", satuan: "tablet", harga: 1500, resep: "ya", satuan_lain: "strip:10:15000;box:100:140000" },
      { sku: "PCT-500", nama: "Paracetamol 500 mg", satuan: "tablet", harga: 500, resep: "tidak", satuan_lain: "strip:10:4500" },
      { sku: "ORS-01", nama: "Oralit", satuan: "sachet", harga: 2000, resep: "tidak", satuan_lain: "" },
    ];
  }
  return [
    { sku: "MIE-GRG", nama: "Indomie Goreng", satuan: "pcs", harga: 3500, satuan_lain: "dus:40:128000" },
    { sku: "AQ-600", nama: "Aqua 600 ml", satuan: "botol", harga: 4000, satuan_lain: "dus:24:84000" },
    { sku: "TEH-KTK", nama: "Teh Kotak 200 ml", satuan: "kotak", harga: 4500, satuan_lain: "pak:6:25000;dus:24:96000" },
  ];
}

export function downloadTemplate(rx: boolean, filename: string) {
  const keys = rx ? ["sku", "nama", "satuan", "harga", "resep", "satuan_lain"] : ["sku", "nama", "satuan", "harga", "satuan_lain"];
  downloadCsv(
    filename,
    templateRows(rx),
    keys.map((k) => ({ key: k, header: k, text: k === "sku" })),
  );
}
