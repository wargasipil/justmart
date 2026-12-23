import { ImportDialog as KitImportDialog, type ImportColumn, type ImportResult, type ImportRow, formatMoney, useT } from "@wargasipil/san-ui-kit";
import { useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import { useTranslation } from "react-i18next";

import type { ImportProductsResponse } from "@gen/inventory_iface/v1/product_pb";

import { CodeText } from "../../../app/CodeText";
import { productClient } from "../../../lib/clients";
import { downloadCsv } from "../../../lib/csv";
import { describeError } from "../../../lib/errors";
import { formatTypedError, typedErrorFromMessages } from "../../../lib/typedErrors";
import { readSheet } from "../../../lib/sheet";
import { type ProductCheckRow, productCheckRows } from "./check";
import { downloadTemplate, type ParsedRow, parseProducts } from "./parse";

// ImportDialog is the product import (design D12, imp_1.png) on the kit's
// 3-step ImportDialog: Pilih file (CSV or .xlsx, the columns, the template),
// Periksa (the server checks every row with nothing saved yet: Baru, Ubah —
// a SKU that exists is UPDATED, matched by SKU — or Salah with the reason;
// the wrong rows can be downloaded), Hasil (Dibuat / Diubah / Dilewati and a
// report). Managers only (the page's gate).

const toRequest = (r: ParsedRow) => ({
  sku: r.sku,
  name: r.name,
  unit: r.unit,
  unitPrice: BigInt(r.unitPrice),
  prescriptionRequired: r.prescriptionRequired,
  units: r.units.map((u) => ({
    name: u.name,
    factor: BigInt(u.factor),
    sellPrice: BigInt(u.sellPrice),
    sellable: true,
    purchasable: true,
    active: true,
  })),
});

interface Checked {
  rows: ProductCheckRow[];
  headers: string[];
  prescriptionColumn: boolean;
}

export function ImportDialog({ open, onOpenChange, pharmacy }: { open: boolean; onOpenChange(open: boolean): void; pharmacy: boolean }) {
  const { t } = useTranslation();
  const { lang } = useT();
  const qc = useQueryClient();
  const checked = useRef<Checked | null>(null);
  const last = useRef<{ res: ImportProductsResponse; sent: ParsedRow[] } | null>(null);
  const noun = t("glossary.product");

  const values = (r: ParsedRow) => ({
    sku: r.sku ? <CodeText value={r.sku} /> : "—",
    name: r.name || "—",
    unit: [r.unit, ...r.units.map((u) => `${u.name} ×${u.factor}`)].filter(Boolean).join(" · ") || "—",
    price: formatMoney(r.unitPrice, lang),
  });

  const columns: ImportColumn[] = [
    { key: "sku", label: t("inventory.products.sku"), mono: true, card: "meta" },
    { key: "name", label: t("inventory.products.name"), card: "title" },
    { key: "unit", label: t("inventory.products.unit") },
    { key: "price", label: t("v2.products.col.price"), numeric: true },
  ];

  const onFile = async (file: File) => {
    let sheet;
    try {
      sheet = await readSheet(file);
    } catch {
      throw new Error(t("v2.products.imp.unreadable"));
    }
    const parsed = parseProducts(sheet, t, pharmacy);
    if (parsed.kind === "missing") throw new Error(t("inventory.products.importMissingColumns", { cols: parsed.columns.join(", ") }));
    const sent = parsed.rows.filter((r) => !r.error);
    const res = sent.length
      ? await productClient.importProducts({
          dryRun: true,
          updateExisting: true,
          prescriptionColumn: parsed.prescriptionColumn,
          products: sent.map(toRequest),
        })
      : null;
    const rows = productCheckRows(parsed.rows, sent, res, t, values, (m) => describeError(new Error(m)), (r) => {
      const te = typedErrorFromMessages(r.commonError, r.productError);
      return te ? formatTypedError(te) : undefined;
    });
    checked.current = { rows, headers: sheet.headers, prescriptionColumn: parsed.prescriptionColumn };
    return { fileName: file.name, rows };
  };

  const onImport = async (rows: ImportRow[]): Promise<ImportResult> => {
    const c = checked.current;
    if (!c) return { created: 0, updated: 0, skipped: 0 };
    const lines = new Set(rows.map((r) => r.line));
    const sent = c.rows.filter((r) => lines.has(r.line)).map((r) => r.parsed);
    const res = await productClient.importProducts({
      updateExisting: true,
      prescriptionColumn: c.prescriptionColumn,
      products: sent.map(toRequest),
    });
    last.current = { res, sent };
    await qc.invalidateQueries({ queryKey: ["products"] });
    await qc.invalidateQueries({ queryKey: ["productDetail"] });
    return { created: res.created, updated: res.updated, skipped: c.rows.length - res.created - res.updated };
  };

  const onErrorsDownload = (rows: ImportRow[]) => {
    const c = checked.current;
    if (!c) return;
    const byLine = new Map(c.rows.map((r) => [r.line, r]));
    const out: Record<string, string>[] = rows.map((r) => ({ ...(byLine.get(r.line)?.parsed.raw ?? {}), alasan: byLine.get(r.line)?.reasonText ?? "" }));
    downloadCsv(t("v2.products.imp.errorsFile"), out, [...c.headers.filter(Boolean), "alasan"].map((h) => ({ key: h, header: h, text: h === "sku" })));
  };

  const onReportDownload = () => {
    const l = last.current;
    if (!l) return;
    const out = l.res.results.map((r) => ({
      baris: l.sent[r.row]?.row ?? "",
      sku: r.sku,
      hasil: t(`v2.products.imp.status.${r.status}`),
      keterangan: r.changes.length ? r.changes.join(", ") : r.message,
    }));
    downloadCsv(t("v2.products.imp.reportFile"), out, [
      { key: "baris", header: "baris" },
      { key: "sku", header: "sku", text: true },
      { key: "hasil", header: "hasil" },
      { key: "keterangan", header: "keterangan" },
    ]);
  };

  return (
    <KitImportDialog
      open={open}
      onOpenChange={({ open: o }) => onOpenChange(o)}
      title={t("v2.products.imp.title")}
      accept=".csv,.xlsx,text/csv"
      acceptLabel={t("v2.products.imp.accept")}
      required={["sku", "nama", "satuan", "harga"]}
      optional={pharmacy ? ["resep", "satuan_lain"] : ["satuan_lain"]}
      onTemplate={() => downloadTemplate(pharmacy, t("v2.products.imp.templateFile"))}
      onFile={onFile}
      columns={columns}
      noun={{ one: noun, other: noun }}
      matchKey="SKU"
      onImport={onImport}
      onErrorsDownload={onErrorsDownload}
      onReportDownload={onReportDownload}
      doneAction={{ label: t("v2.products.imp.see"), onClick: () => undefined }}
    />
  );
}
