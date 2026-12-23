import { Input, Stack, Text } from "@chakra-ui/react";
import { FormDialog, MoneyInput } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { Product } from "@gen/inventory_iface/v1/product_pb";
import type { ProductPriceTier } from "@gen/inventory_iface/v1/product_price_tier_pb";

import { money } from "../format";
import { useSaveTier } from "../mutations";
import { FieldBox, Select } from "./FieldBox";
import { type FieldErrors, saveFailed } from "./saveFailed";

interface TierDialogProps {
  product: Product;
  // null = closed; "new" = add; a tier = edit it.
  editing: ProductPriceTier | "new" | null;
  onClose(): void;
}

// TierDialog adds or edits one wholesale (grosir) rung: buy at least N of one
// sellable unit, pay this price (old ProductPriceTierDrawer). Managers only.
export function TierDialog(props: TierDialogProps) {
  // keyed so each opening starts from that tier's values
  const key = props.editing === null ? "closed" : props.editing === "new" ? "new" : props.editing.id;
  return <TierForm key={key} {...props} />;
}

function TierForm({ product, editing, onClose }: TierDialogProps) {
  const { t } = useTranslation();
  const save = useSaveTier();
  const units = product.units.filter((u) => u.active && u.sellable);
  const tier = editing && editing !== "new" ? editing : null;
  const [unitId, setUnitId] = useState(tier?.productUnitId ?? units.find((u) => u.isBase)?.id ?? units[0]?.id ?? "");
  const [minQty, setMinQty] = useState(String(tier?.minQty ?? 2));
  const [price, setPrice] = useState<number | null>(tier ? Number(tier.price) : null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const unit = units.find((u) => u.id === unitId);

  const submit = async () => {
    const qty = Number(minQty);
    const found: FieldErrors = {};
    if (!unitId) found.productUnitId = t("validation.required");
    if (!Number.isInteger(qty) || qty < 2) found.minQty = t("validation.minValue", { min: 2 });
    if (price === null || price < 0) found.price = t("validation.required");
    setErrors(found);
    if (Object.keys(found).length > 0) return false;
    try {
      await save.mutateAsync({
        id: tier?.id ?? "",
        productId: product.id,
        productUnitId: unitId,
        minQty: qty,
        price: BigInt(Math.round(price ?? 0)),
      });
    } catch (err) {
      return saveFailed(err, setErrors, { productUnitId: "productUnitId", minQty: "minQty", price: "price" });
    }
    notify(t("v2.productDetail.tiers.saved"), "success");
    onClose();
  };

  return (
    <FormDialog
      open={editing !== null}
      onOpenChange={({ open }) => !open && onClose()}
      title={tier ? t("priceTiers.editTitle") : t("priceTiers.addTitle")}
      saveLabel={t("common.save")}
      cancelLabel={t("common.cancel")}
      onSubmit={submit}
    >
      <Stack gap="4">
        <FieldBox label={t("priceTiers.unit")} error={errors.productUnitId} required>
          <Select
            value={unitId}
            onChange={setUnitId}
            options={units.map((u) => ({ value: u.id, label: u.factor > 1n ? `${u.name} ×${u.factor}` : u.name }))}
          />
        </FieldBox>
        <FieldBox label={t("priceTiers.minQty")} error={errors.minQty} hint={t("v2.productDetail.tiers.minQtyHint")} required>
          <Input type="number" min={2} step={1} value={minQty} onChange={(e) => setMinQty(e.currentTarget.value)} />
        </FieldBox>
        <FieldBox label={t("priceTiers.price")} error={errors.price} required>
          <MoneyInput value={price} onValueChange={({ value }) => setPrice(value)} />
        </FieldBox>
        {unit && (
          <Text textStyle="sm" color="ink.muted">
            {t("priceTiers.vsNormal", { price: money(unit.sellPrice), unit: unit.name })}
          </Text>
        )}
      </Stack>
    </FormDialog>
  );
}
