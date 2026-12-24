import { Badge, Box, HStack, Input, SimpleGrid, Stack, Text } from "@chakra-ui/react";
import { FormAlert, FormDialog } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Product } from "@gen/inventory_iface/v1/product_pb";

import { labelCodeMarkup } from "../../../lib/labelCode";
import { readLabelPrefs, saveLabelPrefs, type LabelPrefs } from "../../../lib/labelPrefs";
import {
  buildLabelsSheetHtml,
  clampInt,
  DEFAULT_SHEET_COLUMNS,
  MAX_LABELS_PER_JOB,
  MAX_SHEET_COLUMNS,
  priceText,
  printHtml,
} from "../../../lib/labelSheet";
import { labelUnits } from "../../../lib/labelUnits";
import { money } from "../../productDetail/format";
import { usePrintLabels } from "../../productDetail/mutations";
import { FieldBox, Select } from "../../productDetail/parts/FieldBox";
import { wireMode } from "../../productDetail/parts/LabelDialog";
import { LabelDestinationField, LabelModeField, LabelPreview } from "../../productDetail/parts/labelParts";
import { bulkLines, lineCopies, lineLabel, printableLine, requestItems, sheetCells, totalLabels, type BulkLine } from "../model/bulkLabels";

// BulkLabelDialog is the products list's Cetak label (n) (card CF3): labels
// for every picked product in one job, Barcode or QR, on the thermal printer
// (one PrintProductLabels call = one printer job) or an A4 sheet. One number
// of labels for all, overridable per product in the compact list, and which
// unit's price each label carries (base by default; a picker when the product
// has packs). The job is capped at MAX_LABELS_PER_JOB: the dialog says so and
// will not print past it (the server refuses more too). The code and the
// destination are remembered with the single-product dialog's.
export function BulkLabelDialog({ products, open, onClose, onPrinted }: { products: readonly Product[]; open: boolean; onClose(): void; onPrinted(): void }) {
  return open ? <BulkForm products={products} onClose={onClose} onPrinted={onPrinted} /> : null;
}

function BulkForm({ products, onClose, onPrinted }: { products: readonly Product[]; onClose(): void; onPrinted(): void }) {
  const { t } = useTranslation();
  const print = usePrintLabels();
  const [prefs, setPrefs] = useState(readLabelPrefs);
  const { mode, destination } = prefs;
  const [lines, setLines] = useState<BulkLine[]>(() => bulkLines(products));
  const [all, setAll] = useState("1");
  const [columns, setColumns] = useState(String(DEFAULT_SHEET_COLUMNS));
  const cols = clampInt(columns, 1, MAX_SHEET_COLUMNS);
  const total = totalLabels(lines, all);
  const over = total > MAX_LABELS_PER_JOB;
  const skipped = lines.filter((l) => !printableLine(l));
  const printable = lines.length - skipped.length;
  const title = t("v2.products.labels.title");

  const setPref = (next: Partial<LabelPrefs>) =>
    setPrefs((cur) => {
      const merged = { ...cur, ...next };
      saveLabelPrefs(merged);
      return merged;
    });
  const setLine = (i: number, patch: Partial<BulkLine>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  // One code per SKU, made once per mode (a QR or barcode per product, not per copy).
  const codes = useMemo(() => {
    const m = new Map<string, string>();
    for (const l of lines) if (printableLine(l) && !m.has(l.product.sku)) m.set(l.product.sku, labelCodeMarkup(l.product.sku, mode));
    return m;
  }, [lines, mode]);
  const codeOf = (sku: string) => codes.get(sku) ?? "";
  const sheet = destination === "sheet" && !over && printable > 0 ? buildLabelsSheetHtml(sheetCells(lines, all, money, codeOf), { columns: cols, mode }, title) : "";
  const first = lines.find(printableLine);

  return (
    <FormDialog
      open
      onOpenChange={({ open }) => !open && onClose()}
      title={title}
      description={t("v2.products.labels.description", { count: lines.length })}
      size="lg"
      saveLabel={t("v2.products.labels.print", { count: total })}
      cancelLabel={t("common.cancel")}
      summary={{
        label: t("v2.products.labels.total"),
        value: <span data-testid="bulk-label-total">{t("v2.products.labels.totalValue", { n: total, max: MAX_LABELS_PER_JOB })}</span>,
      }}
      onSubmit={async () => {
        if (over || printable === 0) return false;
        if (destination === "sheet") {
          if (!sheet) return false;
          printHtml(sheet, title);
          onPrinted();
          onClose();
          return;
        }
        try {
          const res = await print.mutateAsync({ items: requestItems(lines, all), mode: wireMode(mode) });
          notify(t("v2.products.labels.sent", { count: res.labels, products: res.products }), "success");
        } catch (err) {
          // Why it failed (printing off, no printer, over the cap, a SKU too long).
          notify.failed({ title: t("v2.productDetail.label.printFailed"), error: err });
          return false;
        }
        onPrinted();
        onClose();
      }}
      data-testid="bulk-label-dialog"
    >
      <Stack gap="4">
        <SimpleGrid columns={{ base: 1, sm: 2 }} gap="4">
          <LabelModeField value={mode} onChange={(m) => setPref({ mode: m })} />
          <LabelDestinationField value={destination} onChange={(d) => setPref({ destination: d })} />
        </SimpleGrid>
        <SimpleGrid columns={{ base: destination === "sheet" ? 2 : 1, sm: 2 }} gap="4">
          <FieldBox label={t("v2.products.labels.copiesAll")} hint={t("v2.products.labels.copiesHint")}>
            <Input
              type="number"
              min={1}
              max={MAX_LABELS_PER_JOB}
              value={all}
              onChange={(e) => setAll(e.currentTarget.value)}
              onBlur={() => setAll(String(clampInt(all, 1, MAX_LABELS_PER_JOB)))}
              data-testid="bulk-label-copies"
            />
          </FieldBox>
          {destination === "sheet" && (
            <FieldBox label={t("inventory.products.label.columns")}>
              <Input
                type="number"
                min={1}
                max={MAX_SHEET_COLUMNS}
                value={columns}
                onChange={(e) => setColumns(e.currentTarget.value)}
                onBlur={() => setColumns(String(cols))}
                data-testid="label-columns"
              />
            </FieldBox>
          )}
        </SimpleGrid>

        {over && <FormAlert status="error" title={t("v2.products.labels.overCap", { max: MAX_LABELS_PER_JOB })} />}
        {skipped.length > 0 && (
          <FormAlert status="warning" title={t("v2.products.labels.skipped", { count: skipped.length, skus: skipped.map((l) => l.product.sku).join(", ") })} />
        )}

        <Stack gap="0" borderWidth="1px" borderColor="border" rounded="md" divideY="1px" data-testid="bulk-label-lines">
          {lines.map((l, i) => {
            const units = labelUnits(l.product);
            const ok = printableLine(l);
            return (
              <Stack
                key={l.product.id}
                direction={{ base: "column", sm: "row" }}
                align={{ base: "stretch", sm: "center" }}
                gap="2"
                px="3"
                py="2"
                data-testid="bulk-label-line"
                data-sku={l.product.sku}
              >
                <Box flex="1" minW="0">
                  <Text fontWeight="medium" truncate>
                    {l.product.name}
                  </Text>
                  <HStack gap="2">
                    <Text textStyle="xs" color="ink.muted" fontFamily="mono" truncate>
                      {l.product.sku}
                    </Text>
                    {!ok && (
                      <Badge size="sm" colorPalette="orange">
                        {t("v2.products.labels.notPrintable")}
                      </Badge>
                    )}
                  </HStack>
                </Box>
                <HStack gap="2" flexShrink={0}>
                  <Box w={{ base: "full", sm: "44" }}>
                    {units.length > 1 ? (
                      <Select value={l.unitId} onChange={(v) => setLine(i, { unitId: v })} ariaLabel={t("purchasing.unit")} testId="bulk-label-unit" options={units.map((u) => ({ value: u.id, label: `${u.name} · ${money(u.price)}` }))} />
                    ) : (
                      <Text textStyle="sm" color="ink.muted" truncate>
                        {priceText(lineLabel(l, money))}
                      </Text>
                    )}
                  </Box>
                  <Input
                    type="number"
                    size="sm"
                    w="20"
                    min={1}
                    max={MAX_LABELS_PER_JOB}
                    value={l.copies}
                    placeholder={String(lineCopies({ ...l, copies: "" }, all))}
                    disabled={!ok}
                    aria-label={t("v2.products.labels.copiesFor", { name: l.product.name })}
                    onChange={(e) => setLine(i, { copies: e.currentTarget.value })}
                    data-testid="bulk-label-line-copies"
                  />
                </HStack>
              </Stack>
            );
          })}
        </Stack>

        <Stack gap="2">
          <Text textStyle="xs" fontWeight="semibold" color="ink.muted" data-testid="label-preview-title">
            {destination === "sheet"
              ? t("v2.productDetail.label.sheetPreview", { n: total, cols, rows: Math.ceil(total / cols) })
              : t("v2.products.labels.previewFirst")}
          </Text>
          {destination === "sheet"
            ? sheet && (
                <Box asChild w="full" h={{ base: "64", md: "72" }} borderWidth="1px" borderColor="border" rounded="md" bg="white">
                  <iframe title={t("inventory.products.label.preview")} srcDoc={sheet} data-testid="label-sheet-preview" />
                </Box>
              )
            : first && (
                <LabelPreview
                  name={first.product.name}
                  svg={codeOf(first.product.sku)}
                  price={priceText(lineLabel(first, money))}
                  qrSku={mode === "qr" ? first.product.sku : undefined}
                />
              )}
        </Stack>
      </Stack>
    </FormDialog>
  );
}
