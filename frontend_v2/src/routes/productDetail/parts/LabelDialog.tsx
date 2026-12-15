import { Input, Stack, Text } from "@chakra-ui/react";
import { FormAlert, FormDialog, notify } from "@wargasipil/san-ui-kit";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { Product } from "@gen/inventory_iface/v1/product_pb";

import { money } from "../format";
import { usePrintLabel } from "../mutations";
import { FieldBox, Select } from "./FieldBox";

// Matches printer.MaxLabelCopies on the backend.
const MAX_COPIES = 100;

// CODE128 code set B: printable ASCII only (mirrors printer.Code128Encodable).
export const printableSku = (sku: string) => sku.length > 0 && /^[\x20-\x7e]+$/.test(sku);

// labelUnits: the sellable units a shelf price can be printed for; a product
// with no unit rows still labels with its own unit and price.
export function labelUnits(p: Product) {
  const units = p.units.filter((u) => u.active && u.sellable).map((u) => ({ id: u.id, name: u.name, price: u.sellPrice }));
  return units.length ? units : [{ id: "", name: p.unit, price: p.unitPrice }];
}

// LabelDialog prints barcode labels on the shop's thermal printer
// (PrintProductLabel, every role: the label carries only name, SKU and the
// selling price). The SKU is the barcode, so the label scans at the till.
// The old dialog's second destination (a sheet for an ordinary printer) needs
// a barcode library this frontend does not have yet: left out.
export function LabelDialog({ product: p, open, onClose }: { product: Product; open: boolean; onClose(): void }) {
  return open ? <LabelForm product={p} onClose={onClose} /> : null;
}

function LabelForm({ product: p, onClose }: { product: Product; onClose(): void }) {
  const { t } = useTranslation();
  const print = usePrintLabel();
  const units = labelUnits(p);
  const [unitId, setUnitId] = useState(p.units.find((u) => u.isBase && u.active && u.sellable)?.id ?? units[0].id);
  const [copies, setCopies] = useState("1");
  const ok = printableSku(p.sku);

  return (
    <FormDialog
      open
      onOpenChange={({ open }) => !open && onClose()}
      title={t("inventory.products.label.title")}
      description={t("inventory.products.label.thermalHint")}
      saveLabel={t("inventory.products.label.print")}
      cancelLabel={t("common.cancel")}
      onSubmit={async () => {
        if (!ok) return false;
        const n = Math.min(MAX_COPIES, Math.max(1, Math.floor(Number(copies) || 1)));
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
        <FieldBox label={t("inventory.products.label.unit")}>
          <Select
            value={unitId}
            onChange={setUnitId}
            options={units.map((u) => ({ value: u.id, label: `${u.name} · ${money(u.price)}` }))}
          />
        </FieldBox>
        <FieldBox label={t("inventory.products.label.copies")}>
          <Input type="number" min={1} max={MAX_COPIES} value={copies} onChange={(e) => setCopies(e.currentTarget.value)} />
        </FieldBox>
        <Text textStyle="xs" color="ink.muted">
          {t("v2.productDetail.label.sheetGap")}
        </Text>
      </Stack>
    </FormDialog>
  );
}
