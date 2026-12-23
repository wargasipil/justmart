import { Box, Button, HStack, Input, Stack, Text } from "@chakra-ui/react";
import { FormDialog } from "@wargasipil/san-ui-kit";
import { notify } from "../../../../core/lib/notify";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { ProductKind, type Product } from "@gen/inventory_iface/v1/product_pb";
import type { RecipeLine } from "@gen/inventory_iface/v1/recipe_pb";

import { productClient } from "../../../../core/lib/clients";
import { serverFieldError } from "../../../../core/lib/formErrors";
import { FieldBox } from "../../../../core/routes/productDetail/parts/FieldBox";
import { PickSearch } from "../../../../core/routes/stock/parts/PickSearch";
import { qtyText, useLangOf } from "../lang";
import { useAddLine, useUpdateLine } from "../queries";

// The ingredients a recipe line may take: Bahan baku (prep items are
// ingredients too), active, searched on the server.
const searchIngredients = async (query: string) =>
  (await productClient.listProducts({ query, kind: ProductKind.INGREDIENT, limit: 8 })).products.filter((p) => p.active);

export interface LineTarget {
  productId: string;
  // null = add a line; a line = change its amount.
  line: RecipeLine | null;
}

// LineDialog adds a bahan to a menu item's recipe (pick it, the amount per
// portion in its recipe unit) or changes a line's amount.
export function LineDialog({ target, onClose }: { target: LineTarget | null; onClose(): void }) {
  const key = target === null ? "closed" : (target.line?.id ?? "new");
  return <LineForm key={key} target={target} onClose={onClose} />;
}

function LineForm({ target, onClose }: { target: LineTarget | null; onClose(): void }) {
  const { t } = useTranslation();
  const lang = useLangOf();
  const add = useAddLine();
  const update = useUpdateLine();
  const line = target?.line ?? null;
  const [picked, setPicked] = useState<Product | null>(null);
  const [qty, setQty] = useState(line ? String(line.qtyBase) : "");
  const [errors, setErrors] = useState<{ component?: string; qty?: string }>({});
  const k = (s: string) => t(`pack.restaurant.recipe.${s}`);
  const unit = line ? line.unit : picked ? picked.units.find((u) => u.isBase)?.name || picked.unit : "";

  const submit = async () => {
    const n = Number(qty);
    const found: typeof errors = {};
    if (!line && !picked) found.component = k("pickRequired");
    if (!Number.isInteger(n) || n <= 0) found.qty = t("serverErrors.recipe.qtyInvalid");
    setErrors(found);
    if (Object.keys(found).length > 0) return false;
    try {
      if (line) await update.mutateAsync({ id: line.id, qtyBase: BigInt(n) });
      else await add.mutateAsync({ productId: target!.productId, componentId: picked!.id, qtyBase: BigInt(n) });
    } catch (err) {
      const fe = serverFieldError(err);
      if (fe.field === "component" || fe.field === "qty") {
        setErrors({ [fe.field]: fe.message });
        return false;
      }
      throw new Error(fe.message);
    }
    notify(line ? k("saved") : k("added"), "success");
    onClose();
  };

  return (
    <FormDialog
      open={target !== null}
      onOpenChange={({ open }) => !open && onClose()}
      title={line ? k("editTitle") : k("addTitle")}
      description={line ? line.componentName : k("addDescription")}
      saveLabel={t("common.save")}
      cancelLabel={t("common.cancel")}
      failedTitle={t("v2.saveFailed")}
      onSubmit={submit}
    >
      <Stack gap="4">
        {!line && (
          <FieldBox label={k("ingredient")} error={errors.component} required>
            <PickSearch<Product>
              value={picked?.id ?? ""}
              chosen={
                picked && (
                  <Text>
                    {picked.name}{" "}
                    <Text as="span" color="ink.muted" fontFamily="mono">
                      {picked.sku}
                    </Text>
                  </Text>
                )
              }
              onPick={setPicked}
              search={searchIngredients}
              itemOf={(p) => ({ id: p.id, label: p.name, hint: p.sku })}
              queryKey="recipe-ingredient"
              placeholder={k("searchIngredient")}
              ariaLabel={k("ingredient")}
              empty={k("noIngredient")}
              invalid={!!errors.component}
              testId="recipe-ingredient"
            />
          </FieldBox>
        )}
        <FieldBox label={k("qty")} error={errors.qty} hint={unit ? k("qtyHint") : undefined} required>
          <HStack gap="2">
            <Input
              name="qty"
              type="number"
              inputMode="numeric"
              min={1}
              step={1}
              maxW="40"
              value={qty}
              onChange={(e) => setQty(e.currentTarget.value)}
              aria-label={k("qty")}
            />
            <Box color="ink.muted" textStyle="sm" minW="0">
              {unit}
            </Box>
          </HStack>
        </FieldBox>
        {line && Number(qty) > 0 && (
          <Text textStyle="sm" color="ink.muted">
            {k("perPortion")}: {qtyText(Number(qty), unit, lang)}
          </Text>
        )}
      </Stack>
    </FormDialog>
  );
}

// AddLineButton: the recipe card's outline button.
export function AddLineButton({ onClick }: { onClick(): void }) {
  const { t } = useTranslation();
  return (
    <Button size="sm" variant="outline" onClick={onClick} data-testid="recipe-add">
      + {t("pack.restaurant.recipe.addLine")}
    </Button>
  );
}
