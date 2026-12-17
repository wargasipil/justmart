import { ImportDialog, type ImportColumn, type ImportResult, type ImportRow } from "@wargasipil/san-ui-kit";
import { useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import { useTranslation } from "react-i18next";

import type { ImportStockResponse } from "@gen/inventory_iface/v1/batch_pb";

import { CodeText } from "../../../app/CodeText";
import { batchClient } from "../../../lib/clients";
import { downloadCsv } from "../../../lib/csv";
import { describeError } from "../../../lib/errors";
import { readSheet } from "../../../lib/sheet";
import { warehouseCall } from "../../../lib/warehouse";
import { usePack } from "../../../pack/active";
import { isoText, money, num, useLang } from "../format";
import { type StockCheckRow, stockCheckRows } from "./check";
import { downloadStockTemplate, parseStock, type StockRow } from "./parse";

const toRequest = (r: StockRow) => ({
  sku: r.sku,
  quantity: BigInt(r.quantity),
  unit: r.unit,
  costPrice: BigInt(r.cost),
  batchNumber: r.batchNumber,
  expiryDate: r.expiryDate,
  manufacturerCode: r.manufacturerCode,
});

export interface StockImportTarget {
  warehouseId: string;
  warehouseName: string;
}

// StockImportDialog is Impor stok (design D12, the same 3 steps as the
// product import): opening stock from a CSV or Excel file, one lot per row,
// into the warehouse the Batch page shows. Periksa asks the server
// (ImportStock dry_run) with nothing saved; a lot already there (same SKU and
// batch number) is skipped, never doubled. Managers only.
export function StockImportDialog({ target, onClose }: { target: StockImportTarget | null; onClose(): void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const qc = useQueryClient();
  const rx = usePack().features.prescriptions;
  const checked = useRef<{ rows: StockCheckRow[]; headers: string[] } | null>(null);
  const last = useRef<{ res: ImportStockResponse; sent: StockRow[] } | null>(null);
  const wh = target?.warehouseId ?? "";

  const values = (r: StockRow) => ({
    sku: r.sku ? <CodeText value={r.sku} /> : "—",
    qty: r.quantity ? `${num(r.quantity, lang)}${r.unit ? ` ${r.unit}` : ""}` : "—",
    batch: r.batchNumber ? <CodeText value={r.batchNumber} /> : "—",
    expiry: r.expiryDate ? isoText(r.expiryDate, lang) : t("inventory.batches.noExpiry"),
    cost: money(r.cost, lang),
  });
  const columns: ImportColumn[] = [
    { key: "sku", label: "SKU", mono: true, card: "title" },
    { key: "qty", label: t("v2.stock.imp.col.qty"), numeric: true },
    { key: "batch", label: t("v2.stock.imp.col.batch"), mono: true, card: "meta" },
    { key: "expiry", label: t("v2.stock.imp.col.expiry") },
    { key: "cost", label: t("v2.stock.imp.col.cost"), numeric: true },
  ];

  const onFile = async (file: File) => {
    let sheet;
    try {
      sheet = await readSheet(file);
    } catch {
      throw new Error(t("v2.products.imp.unreadable"));
    }
    const parsed = parseStock(sheet, t);
    if (parsed.kind === "missing") throw new Error(t("v2.stock.imp.missing", { cols: parsed.columns.join(", ") }));
    const sent = parsed.rows.filter((r) => !r.error);
    const res = sent.length ? await batchClient.importStock({ dryRun: true, rows: sent.map(toRequest) }, warehouseCall(wh)) : null;
    const rows = stockCheckRows(parsed.rows, sent, res, t, values, (m) => describeError(new Error(m)));
    checked.current = { rows, headers: sheet.headers };
    return { fileName: file.name, rows };
  };

  const onImport = async (rows: ImportRow[]): Promise<ImportResult> => {
    const c = checked.current;
    if (!c) return { created: 0, updated: 0, skipped: 0 };
    const lines = new Set(rows.map((r) => r.line));
    const sent = c.rows.filter((r) => lines.has(r.line)).map((r) => r.parsed);
    const res = await batchClient.importStock({ rows: sent.map(toRequest) }, warehouseCall(wh));
    last.current = { res, sent };
    await Promise.all(["stock", "products", "productDetail", "warehouses"].map((k) => qc.invalidateQueries({ queryKey: [k] })));
    return { created: res.created, updated: 0, skipped: c.rows.length - res.created };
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
      hasil: t(`v2.stock.imp.status.${r.status}`),
      keterangan: r.message,
    }));
    downloadCsv(t("v2.products.imp.reportFile"), out, [
      { key: "baris", header: "baris" },
      { key: "sku", header: "sku", text: true },
      { key: "hasil", header: "hasil" },
      { key: "keterangan", header: "keterangan" },
    ]);
  };

  return (
    <ImportDialog
      open={target !== null}
      onOpenChange={({ open }) => !open && onClose()}
      title={target ? t("v2.stock.imp.title", { warehouse: target.warehouseName }) : ""}
      accept=".csv,.xlsx,text/csv"
      acceptLabel={t("v2.products.imp.accept")}
      required={["sku", "jumlah"]}
      optional={["satuan", "modal", "no_batch", "kedaluwarsa", "kode_pabrik"]}
      onTemplate={() => downloadStockTemplate(rx, t("v2.stock.imp.templateFile"))}
      onFile={onFile}
      columns={columns}
      noun={{ one: t("v2.stock.imp.noun"), other: t("v2.stock.imp.noun") }}
      matchKey={t("v2.stock.imp.matchKey")}
      onImport={onImport}
      onErrorsDownload={onErrorsDownload}
      onReportDownload={onReportDownload}
      doneAction={{ label: t("v2.stock.imp.see"), onClick: () => undefined }}
    />
  );
}
