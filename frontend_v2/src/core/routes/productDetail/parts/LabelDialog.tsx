import { Box, Input, SimpleGrid, Stack, Text } from "@chakra-ui/react";
import { FormAlert, FormDialog } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { LabelMode as WireLabelMode, type Product } from "@gen/inventory_iface/v1/product_pb";

import { isCode128Encodable } from "../../../lib/barcode";
import { labelCodeMarkup } from "../../../lib/labelCode";
import { readLabelPrefs, saveLabelPrefs, type LabelDestination } from "../../../lib/labelPrefs";
import {
  buildLabelSheetHtml,
  clampInt,
  DEFAULT_SHEET_COLUMNS,
  MAX_LABEL_COPIES,
  MAX_SHEET_COLUMNS,
  priceText,
  printHtml,
  sheetRows,
  type LabelMode,
} from "../../../lib/labelSheet";
import { labelUnits } from "../../../lib/labelUnits";
import { money } from "../format";
import { usePrintLabel } from "../mutations";
import { FieldBox, Select } from "./FieldBox";
import { LabelDestinationField, LabelModeField, LabelPreview } from "./labelParts";

export { labelUnits };
export type { LabelDestination };

// CODE128 code set B: printable ASCII only (mirrors printer.Code128Encodable).
export const printableSku = (sku: string) => isCode128Encodable(sku);

// wireMode is the RPC's LabelMode for the dialog's choice.
export const wireMode = (m: LabelMode) => (m === "qr" ? WireLabelMode.QR : WireLabelMode.BARCODE);

// LabelDialog prints labels (every role: a label carries only name, SKU and
// the selling price). The SKU is the code, so a label scans at the till:
// as a CODE128 barcode, or as a QR for 2D scanners (card CF3; same value).
// As the old ProductLabelDialog: the unit whose price goes on the label, how
// many, and the destination; a sheet also picks labels per row. The code and
// the destination are remembered in this browser (lib/labelPrefs). The
// preview is the label itself (thermal) or the sheet as it will print.
export function LabelDialog({ product: p, open, onClose }: { product: Product; open: boolean; onClose(): void }) {
  return open ? <LabelForm product={p} onClose={onClose} /> : null;
}

function LabelForm({ product: p, onClose }: { product: Product; onClose(): void }) {
  const { t } = useTranslation();
  const print = usePrintLabel();
  const units = labelUnits(p);
  const [prefs, setPrefs] = useState(readLabelPrefs);
  const { destination, mode } = prefs;
  const [unitId, setUnitId] = useState(p.units.find((u) => u.isBase && u.active && u.sellable)?.id ?? units[0].id);
  const [copies, setCopies] = useState("1");
  const [columns, setColumns] = useState(String(DEFAULT_SHEET_COLUMNS));
  const ok = printableSku(p.sku);
  const unit = units.find((u) => u.id === unitId) ?? units[0];
  const n = clampInt(copies, 1, MAX_LABEL_COPIES);
  const cols = clampInt(columns, 1, MAX_SHEET_COLUMNS);
  const label = { name: p.name, sku: p.sku, unitName: unit.name, price: money(unit.price) };
  const title = `${p.name} — ${p.sku}`;
  const svg = useMemo(() => (ok ? labelCodeMarkup(p.sku, mode) : ""), [ok, p.sku, mode]);
  const sheet = destination === "sheet" ? buildLabelSheetHtml(label, { columns: cols, copies: n }, title, svg, mode) : "";
  const setPref = (next: Partial<typeof prefs>) =>
    setPrefs((cur) => {
      const merged = { ...cur, ...next };
      saveLabelPrefs(merged);
      return merged;
    });
  const setDestination = (d: LabelDestination) => setPref({ destination: d });

  return (
    <FormDialog
      open
      onOpenChange={({ open }) => !open && onClose()}
      title={t("inventory.products.label.title")}
      size="lg"
      saveLabel={t("inventory.products.label.print")}
      cancelLabel={t("common.cancel")}
      onSubmit={async () => {
        if (!ok) return false;
        if (destination === "sheet") {
          if (!sheet) return false;
          printHtml(sheet, title);
          onClose();
          return;
        }
        try {
          const res = await print.mutateAsync({ productId: p.id, productUnitId: unitId, copies: n, mode: wireMode(mode) });
          notify(t("inventory.products.label.sent", { count: res.copies }), "success");
        } catch (err) {
          // Why it failed (printing off, no printer, a SKU too long for the paper).
          notify.failed({ title: t("v2.productDetail.label.printFailed"), error: err });
          return false;
        }
        onClose();
      }}
    >
      <Stack gap="4">
        {!ok && <FormAlert status="warning" title={t("inventory.products.label.skuNotPrintable", { sku: p.sku })} />}
        <SimpleGrid columns={{ base: 1, sm: 2 }} gap="4">
          <LabelModeField value={mode} onChange={(m) => setPref({ mode: m })} />
          <LabelDestinationField value={destination} onChange={setDestination} />
        </SimpleGrid>
        <SimpleGrid columns={{ base: 1, sm: destination === "sheet" ? 3 : 2 }} gap="4">
          <FieldBox label={t("inventory.products.label.unit")}>
            <Select
              value={unitId}
              onChange={setUnitId}
              options={units.map((u) => ({ value: u.id, label: `${u.name} · ${money(u.price)}` }))}
            />
          </FieldBox>
          <FieldBox label={t("inventory.products.label.copies")}>
            <Input
              type="number"
              min={1}
              max={MAX_LABEL_COPIES}
              value={copies}
              onChange={(e) => setCopies(e.currentTarget.value)}
              onBlur={() => setCopies(String(n))}
              data-testid="label-copies"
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

        <Stack gap="2">
          <Text textStyle="xs" fontWeight="semibold" color="ink.muted" data-testid="label-preview-title">
            {destination === "sheet"
              ? t("v2.productDetail.label.sheetPreview", { n, cols, rows: sheetRows({ columns: cols, copies: n }) })
              : t("inventory.products.label.preview")}
          </Text>
          {destination === "sheet" ? (
            sheet && (
              <Box asChild w="full" h={{ base: "64", md: "72" }} borderWidth="1px" borderColor="border" rounded="md" bg="white">
                <iframe title={t("inventory.products.label.preview")} srcDoc={sheet} data-testid="label-sheet-preview" />
              </Box>
            )
          ) : (
            <LabelPreview name={p.name} svg={svg} price={priceText(label)} qrSku={mode === "qr" ? p.sku : undefined} />
          )}
        </Stack>
      </Stack>
    </FormDialog>
  );
}
