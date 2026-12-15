import type { TFunction } from "i18next";

import { downloadCsv, parseCsv } from "./csv";

// The import's CSV rules, ported from the old ImportProductsDialog: the
// headers (and their Indonesian aliases), the required columns, the optional
// `units` cell ("name:factor:price;..."), and the template file.

const ALIASES = {
  sku: ["sku"],
  name: ["name", "nama"],
  unit: ["unit", "satuan"],
  unitPrice: ["unit_price", "price", "unitprice", "harga"],
  prescriptionRequired: ["prescription_required", "rx", "resep", "prescription"],
  units: ["units", "packs"],
} as const;
type Field = keyof typeof ALIASES;
const REQUIRED: readonly Field[] = ["sku", "name", "unit", "unitPrice"];
const TRUTHY = new Set(["1", "true", "yes", "ya", "y", "x"]);

// Whole rupiah: thousands separators allowed.
const toDigits = (s: string) => s.replace(/[.,\s]/g, "");

export interface ParsedUnit {
  name: string;
  factor: number;
  sellPrice: number;
}

export interface ParsedRow {
  row: number;
  sku: string;
  name: string;
  unit: string;
  unitPrice: number;
  prescriptionRequired: boolean;
  units: ParsedUnit[];
  error?: string;
}

export type ParseResult = { kind: "rows"; rows: ParsedRow[] } | { kind: "missing"; columns: string[] } | { kind: "unreadable" };

function header(headers: string[], field: Field): string | null {
  return ALIASES[field].find((a) => headers.includes(a)) ?? null;
}

// Mirrors the backend's unit rules: a name, a whole factor > 1, a price >= 0.
function parseUnits(cell: string, t: TFunction): { units: ParsedUnit[]; error?: string } {
  const out: ParsedUnit[] = [];
  for (const entry of cell.split(";").map((s) => s.trim()).filter(Boolean)) {
    const parts = entry.split(":");
    if (parts.length !== 3 || !parts[0].trim()) return { units: [], error: t("inventory.products.importErrUnitFormat") };
    const name = parts[0].trim();
    const factor = toDigits(parts[1]);
    const price = toDigits(parts[2]);
    if (!/^\d+$/.test(factor) || Number(factor) <= 1) return { units: [], error: t("inventory.products.importErrUnitFactor", { name }) };
    if (!/^\d+$/.test(price)) return { units: [], error: t("inventory.products.importErrUnitPrice", { name }) };
    out.push({ name, factor: Number(factor), sellPrice: Number(price) });
  }
  return { units: out };
}

export function parseProductsCsv(text: string, t: TFunction, pharmacy: boolean): ParseResult {
  let parsed: ReturnType<typeof parseCsv>;
  try {
    parsed = parseCsv(text);
  } catch {
    return { kind: "unreadable" };
  }
  const map = Object.fromEntries((Object.keys(ALIASES) as Field[]).map((f) => [f, header(parsed.headers, f)])) as Record<
    Field,
    string | null
  >;
  const missing = REQUIRED.filter((f) => !map[f]);
  if (missing.length > 0) return { kind: "missing", columns: missing.map((f) => ALIASES[f][0]) };
  const get = (r: Record<string, string>, f: Field) => (map[f] ? (r[map[f]] ?? "") : "");
  const rows = parsed.rows.map((r, i): ParsedRow => {
    const sku = get(r, "sku");
    const name = get(r, "name");
    const unit = get(r, "unit");
    const digits = toDigits(get(r, "unitPrice"));
    const { units, error: unitsError } = parseUnits(get(r, "units"), t);
    let error: string | undefined;
    if (!sku || !name || !unit) error = t("inventory.products.importErrRequired");
    else if (!/^\d+$/.test(digits)) error = t("inventory.products.importErrPrice");
    else error = unitsError;
    return {
      row: i + 1,
      sku,
      name,
      unit,
      unitPrice: digits === "" ? 0 : Number(digits),
      // "Requires prescription" exists only in pharmacy mode.
      prescriptionRequired: pharmacy && TRUTHY.has(get(r, "prescriptionRequired").toLowerCase()),
      units,
      error,
    };
  });
  return { kind: "rows", rows };
}

export function downloadTemplate() {
  downloadCsv(
    "products-template.csv",
    [
      { sku: "AMOX500", name: "Amoxicillin 500mg", unit: "tablet", unit_price: 1500, prescription_required: "yes", units: "box:100:140000;strip:10:15000" },
      { sku: "ORS-SACHET", name: "Oralit", unit: "sachet", unit_price: 2000, prescription_required: "no", units: "box:24:45000" },
      { sku: "PARA500", name: "Paracetamol 500mg", unit: "tablet", unit_price: 500, prescription_required: "no", units: "" },
    ],
    [
      { key: "sku", header: "sku", text: true },
      { key: "name", header: "name" },
      { key: "unit", header: "unit" },
      { key: "unit_price", header: "unit_price" },
      { key: "prescription_required", header: "prescription_required" },
      { key: "units", header: "units" },
    ],
  );
}
