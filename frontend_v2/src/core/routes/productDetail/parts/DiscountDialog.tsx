import { Input, SimpleGrid, Stack } from "@chakra-ui/react";
import { FormDialog, MoneyInput } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { ProductDiscount } from "@gen/inventory_iface/v1/product_discount_pb";
import type { Product } from "@gen/inventory_iface/v1/product_pb";

import { useSaveDiscount } from "../mutations";
import { FieldBox, Select } from "./FieldBox";
import { type FieldErrors, saveFailed } from "./saveFailed";

type Mode = "FIXED" | "PERCENT" | "FIXED_ITEM" | "PERCENT_ITEM";
const MODES: readonly Mode[] = ["FIXED", "PERCENT", "FIXED_ITEM", "PERCENT_ITEM"];
const MODE_KEY: Record<Mode, string> = {
  FIXED: "productDiscounts.modeFixed",
  PERCENT: "productDiscounts.modePercent",
  FIXED_ITEM: "productDiscounts.modeFixedItem",
  PERCENT_ITEM: "productDiscounts.modePercentItem",
};

export function modeOf(d: { discountType: string; perItem: boolean }): Mode {
  const pct = d.discountType === "PERCENT";
  return d.perItem ? (pct ? "PERCENT_ITEM" : "FIXED_ITEM") : pct ? "PERCENT" : "FIXED";
}
export const modeLabelKey = (d: { discountType: string; perItem: boolean }) => MODE_KEY[modeOf(d)];

interface DiscountDialogProps {
  product: Product;
  editing: ProductDiscount | "new" | null;
  onClose(): void;
}

// DiscountDialog adds or edits one automatic discount rule of the product
// (old ProductDiscountDrawer): fixed or percent, on the line or per item, from
// a minimum quantity of a unit, until an optional end date. Managers only.
export function DiscountDialog(props: DiscountDialogProps) {
  const key = props.editing === null ? "closed" : props.editing === "new" ? "new" : props.editing.id;
  return <DiscountForm key={key} {...props} />;
}

function DiscountForm({ product, editing, onClose }: DiscountDialogProps) {
  const { t } = useTranslation();
  const save = useSaveDiscount();
  const d = editing && editing !== "new" ? editing : null;
  const units = product.units.filter((u) => u.active);
  const [mode, setMode] = useState<Mode>(d ? modeOf(d) : "FIXED");
  const pct = mode === "PERCENT" || mode === "PERCENT_ITEM";
  // percent in the form, basis points on the wire; rupiah otherwise.
  const [value, setValue] = useState<number | null>(d ? (d.discountType === "PERCENT" ? Number(d.value) / 100 : Number(d.value)) : null);
  const [minQty, setMinQty] = useState(String(d?.minQty ?? 0));
  const [unitId, setUnitId] = useState(d?.minQtyUnitId ?? "");
  const [expiresAt, setExpiresAt] = useState(d?.expiresAt ?? "");
  const [errors, setErrors] = useState<FieldErrors>({});

  const submit = async () => {
    const qty = Number(minQty || 0);
    const found: FieldErrors = {};
    if (value === null || value < 0 || (pct && value > 100)) found.value = t("validation.invalid");
    if (!Number.isInteger(qty) || qty < 0) found.minQty = t("validation.minValue", { min: 0 });
    setErrors(found);
    if (Object.keys(found).length > 0) return false;
    try {
      await save.mutateAsync({
        id: d?.id ?? "",
        productId: product.id,
        discountType: pct ? "PERCENT" : "FIXED",
        perItem: mode === "FIXED_ITEM" || mode === "PERCENT_ITEM",
        value: BigInt(Math.round((value ?? 0) * (pct ? 100 : 1))),
        minQty: qty,
        minQtyUnitId: unitId,
        expiresAt,
      });
    } catch (err) {
      const fields = { value: "value", minQty: "minQty", minQtyUnitId: "minQty", expiresAt: "expiresAt" };
      return saveFailed(err, setErrors, fields);
    }
    notify(t("v2.productDetail.discounts.saved"), "success");
    onClose();
  };

  return (
    <FormDialog
      open={editing !== null}
      onOpenChange={({ open }) => !open && onClose()}
      title={d ? t("productDiscounts.editTitle") : t("productDiscounts.addTitle")}
      saveLabel={t("common.save")}
      cancelLabel={t("common.cancel")}
      onSubmit={submit}
    >
      <Stack gap="4">
        <FieldBox label={t("productDiscounts.mode")} required>
          <Select value={mode} onChange={(v) => setMode(v as Mode)} options={MODES.map((m) => ({ value: m, label: t(MODE_KEY[m]) }))} />
        </FieldBox>
        <FieldBox
          label={pct ? t("productDiscounts.valuePercent") : t("productDiscounts.valueFixed")}
          error={errors.value}
          hint={pct ? t("v2.productDetail.discounts.percentHint") : undefined}
          required
        >
          {pct ? (
            <Input
              type="number"
              min={0}
              max={100}
              step="0.01"
              value={value ?? ""}
              onChange={(e) => setValue(e.currentTarget.value === "" ? null : Number(e.currentTarget.value))}
            />
          ) : (
            <MoneyInput value={value} onValueChange={({ value }) => setValue(value)} />
          )}
        </FieldBox>
        <SimpleGrid columns={{ base: 1, md: 2 }} gap="3">
          <FieldBox label={t("productDiscounts.minQty")} error={errors.minQty}>
            <Input type="number" min={0} step={1} value={minQty} onChange={(e) => setMinQty(e.currentTarget.value)} />
          </FieldBox>
          <FieldBox label={t("productDiscounts.minQtyUnit")}>
            <Select
              value={unitId}
              onChange={setUnitId}
              options={units.map((u) => ({ value: u.isBase ? "" : u.id, label: u.factor > 1n ? `${u.name} ×${u.factor}` : u.name }))}
            />
          </FieldBox>
        </SimpleGrid>
        <FieldBox label={t("productDiscounts.expiresAt")} error={errors.expiresAt} hint={t("productDiscounts.noExpiry")}>
          <Input type="date" value={expiresAt} onChange={(e) => setExpiresAt(e.currentTarget.value)} />
        </FieldBox>
      </Stack>
    </FormDialog>
  );
}
