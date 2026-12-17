import { Box, Input, SegmentGroup, SimpleGrid, Stack, Text } from "@chakra-ui/react";
import { FormAlert, FormDialog, notify } from "@wargasipil/san-ui-kit";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Product } from "@gen/inventory_iface/v1/product_pb";

import { barcodeSvgMarkup, isCode128Encodable } from "../../../lib/barcode";
import {
  buildLabelSheetHtml,
  clampInt,
  DEFAULT_SHEET_COLUMNS,
  MAX_LABEL_COPIES,
  MAX_SHEET_COLUMNS,
  priceText,
  printHtml,
  sheetRows,
} from "../../../lib/labelSheet";
import { money } from "../format";
import { usePrintLabel } from "../mutations";
import { FieldBox, Select } from "./FieldBox";

// CODE128 code set B: printable ASCII only (mirrors printer.Code128Encodable).
export const printableSku = (sku: string) => isCode128Encodable(sku);

// labelUnits: the sellable units a shelf price can be printed for; a product
// with no unit rows still labels with its own unit and price.
export function labelUnits(p: Product) {
  const units = p.units.filter((u) => u.active && u.sellable).map((u) => ({ id: u.id, name: u.name, price: u.sellPrice }));
  return units.length ? units : [{ id: "", name: p.unit, price: p.unitPrice }];
}

// Where the labels come out: the shop's thermal printer (PrintProductLabel on
// the server, same dispatch as receipts) or an A4 sheet for an ordinary
// printer, laid out here and printed through the browser's print dialog.
export type LabelDestination = "thermal" | "sheet";

// LabelDialog prints barcode labels (every role: a label carries only name,
// SKU and the selling price). The SKU is the barcode, so a label scans at the
// till. As the old ProductLabelDialog: the unit whose price goes on the
// label, how many, and the destination; a sheet also picks labels per row.
// The preview is the label itself (thermal) or the sheet as it will print.
export function LabelDialog({ product: p, open, onClose }: { product: Product; open: boolean; onClose(): void }) {
  return open ? <LabelForm product={p} onClose={onClose} /> : null;
}

function LabelForm({ product: p, onClose }: { product: Product; onClose(): void }) {
  const { t } = useTranslation();
  const print = usePrintLabel();
  const units = labelUnits(p);
  const [destination, setDestination] = useState<LabelDestination>("thermal");
  const [unitId, setUnitId] = useState(p.units.find((u) => u.isBase && u.active && u.sellable)?.id ?? units[0].id);
  const [copies, setCopies] = useState("1");
  const [columns, setColumns] = useState(String(DEFAULT_SHEET_COLUMNS));
  const ok = printableSku(p.sku);
  const unit = units.find((u) => u.id === unitId) ?? units[0];
  const n = clampInt(copies, 1, MAX_LABEL_COPIES);
  const cols = clampInt(columns, 1, MAX_SHEET_COLUMNS);
  const label = { name: p.name, sku: p.sku, unitName: unit.name, price: money(unit.price) };
  const title = `${p.name} — ${p.sku}`;
  const svg = useMemo(() => (ok ? barcodeSvgMarkup(p.sku, { width: 2, height: 50, fontSize: 13, margin: 4 }) : ""), [ok, p.sku]);
  const sheet = destination === "sheet" ? buildLabelSheetHtml(label, { columns: cols, copies: n }, title, svg) : "";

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
          const res = await print.mutateAsync({ productId: p.id, productUnitId: unitId, copies: n });
          notify(t("inventory.products.label.sent", { count: res.copies }), "success");
        } catch {
          return false; // the global failed toast says why (printing off, no printer)
        }
        onClose();
      }}
    >
      <Stack gap="4">
        {!ok && <FormAlert status="warning" title={t("inventory.products.label.skuNotPrintable", { sku: p.sku })} />}
        <FieldBox
          label={t("inventory.products.label.destination")}
          hint={destination === "thermal" ? t("inventory.products.label.thermalHint") : t("v2.productDetail.label.sheetHint")}
        >
          <SegmentGroup.Root
            size="sm"
            value={destination}
            onValueChange={(e) => setDestination(e.value === "sheet" ? "sheet" : "thermal")}
            data-testid="label-destination"
            css={{
              "& [data-part=indicator]": { bg: "brand.solid", boxShadow: "none" },
              "& [data-part=item][data-state=checked]": { color: "brand.contrast", fontWeight: "semibold" },
            }}
          >
            <SegmentGroup.Indicator />
            <SegmentGroup.Items
              items={[
                { value: "thermal", label: t("inventory.products.label.thermal") },
                { value: "sheet", label: t("v2.productDetail.label.sheet") },
              ]}
            />
          </SegmentGroup.Root>
        </FieldBox>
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
            <LabelPreview name={p.name} svg={svg} price={priceText(label)} />
          )}
        </Stack>
      </Stack>
    </FormDialog>
  );
}

// LabelPreview: one label as it comes out (name, barcode, price per unit),
// black on white in both themes like the paper.
export function LabelPreview({ name, svg, price }: { name: string; svg: string; price: string }) {
  return (
    <Stack
      align="center"
      gap="1"
      p="3"
      borderWidth="1px"
      borderColor="border"
      borderStyle="dashed"
      rounded="md"
      bg="white"
      color="black"
      data-testid="label-preview"
    >
      <Text fontWeight="semibold" textAlign="center" lineClamp={2}>
        {name}
      </Text>
      {svg && <Box maxW="full" css={{ "& svg": { maxWidth: "100%", height: "auto" } }} dangerouslySetInnerHTML={{ __html: svg }} />}
      <Text fontWeight="bold" textStyle="lg">
        {price}
      </Text>
    </Stack>
  );
}
