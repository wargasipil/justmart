import { Box, Button, Checkbox, Flex, HStack, IconButton, Input, Stack, Text } from "@chakra-ui/react";
import { FormDialog, MoneyInput } from "@wargasipil/san-ui-kit";
import { notify } from "../../../../core/lib/notify";
import { Trash2Icon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { MenuOption } from "@gen/inventory_iface/v1/modifier_pb";
import { ProductKind, type Product } from "@gen/inventory_iface/v1/product_pb";

import { productClient } from "../../../../core/lib/clients";
import { serverFieldError } from "../../../../core/lib/formErrors";
import { FieldBox } from "../../../../core/routes/productDetail/parts/FieldBox";
import { PickSearch } from "../../../../core/routes/stock/parts/PickSearch";
import { money, qtyText, useLangOf } from "../../recipes/lang";
import { useAddOptionIngredient, useCreateOption, useRemoveOptionIngredient, useUpdateOption } from "../queries";

// An option's ingredients are Bahan baku (prep items included), active.
const searchIngredients = async (query: string) =>
  (await productClient.listProducts({ query, kind: ProductKind.INGREDIENT, limit: 8 })).products.filter((p) => p.active);

export interface OptionTarget {
  groupId: string;
  groupName: string;
  // null = a new option.
  option: MenuOption | null;
}

// OptionDialog adds or changes an option: its name, the price it adds to the
// dish, whether it is picked by default, and (once it exists) its own
// ingredients, drawn from stock beside the dish's recipe when it is sold.
export function OptionDialog({ target, onClose }: { target: OptionTarget | null; onClose(): void }) {
  const key = target === null ? "closed" : (target.option?.id ?? "new");
  return <OptionForm key={key} target={target} onClose={onClose} />;
}

function OptionForm({ target, onClose }: { target: OptionTarget | null; onClose(): void }) {
  const { t } = useTranslation();
  const create = useCreateOption();
  const update = useUpdateOption();
  const o = target?.option ?? null;
  const [name, setName] = useState(o?.name ?? "");
  const [price, setPrice] = useState<number | null>(o && o.priceDelta > 0n ? Number(o.priceDelta) : null);
  const [isDefault, setDefault] = useState(o?.isDefault ?? false);
  const [errors, setErrors] = useState<{ name?: string; price?: string }>({});
  const k = (s: string, x: Record<string, unknown> = {}) => t(`pack.restaurant.options.option.${s}`, x);

  const submit = async () => {
    if (!name.trim()) {
      setErrors({ name: t("serverErrors.modifier.nameInvalid") });
      return false;
    }
    const input = { name, priceDelta: BigInt(Math.max(0, Math.round(price ?? 0))), isDefault };
    try {
      if (o) await update.mutateAsync({ id: o.id, ...input });
      else await create.mutateAsync({ groupId: target!.groupId, ...input });
    } catch (err) {
      const fe = serverFieldError(err);
      if (fe.field === "name" || fe.field === "price") {
        setErrors({ [fe.field]: fe.message });
        return false;
      }
      throw new Error(fe.message);
    }
    notify(o ? k("saved") : k("added", { name: name.trim() }), "success");
    onClose();
  };

  return (
    <FormDialog
      open={target !== null}
      onOpenChange={({ open }) => !open && onClose()}
      title={o ? k("editTitle") : k("addTitle")}
      description={target?.groupName}
      saveLabel={t("common.save")}
      cancelLabel={t("common.cancel")}
      failedTitle={t("v2.saveFailed")}
      onSubmit={submit}
    >
      <Stack gap="4">
        <FieldBox label={k("name")} error={errors.name} required>
          <Input name="name" value={name} maxLength={40} onChange={(e) => setName(e.currentTarget.value)} aria-label={k("name")} data-testid="option-name" />
        </FieldBox>
        <FieldBox label={k("price")} error={errors.price} hint={k("priceHint")}>
          <MoneyInput value={price} onValueChange={({ value }) => setPrice(value)} aria-label={k("price")} data-testid="option-price" />
        </FieldBox>
        <Checkbox.Root checked={isDefault} onCheckedChange={({ checked }) => setDefault(checked === true)} colorPalette="brand" data-testid="option-default">
          <Checkbox.HiddenInput />
          <Checkbox.Control />
          <Checkbox.Label>{k("default")}</Checkbox.Label>
        </Checkbox.Root>
        {o ? <Ingredients option={o} /> : <Text textStyle="xs" color="ink.muted">{k("ingredientsLater")}</Text>}
      </Stack>
    </FormDialog>
  );
}

// Ingredients: an option's own bahan, each saved at once (add / remove).
function Ingredients({ option: o }: { option: MenuOption }) {
  const { t } = useTranslation();
  const lang = useLangOf();
  const add = useAddOptionIngredient();
  const remove = useRemoveOptionIngredient();
  const [picked, setPicked] = useState<Product | null>(null);
  const [qty, setQty] = useState("");
  const [error, setError] = useState<string>();
  const [lines, setLines] = useState(o.ingredients);
  const k = (s: string, x: Record<string, unknown> = {}) => t(`pack.restaurant.options.option.${s}`, x);
  const unit = picked ? picked.units.find((u) => u.isBase)?.name || picked.unit : "";

  const linesOf = (res: { options?: { groups: { options: MenuOption[] }[] } }) =>
    res.options?.groups.flatMap((g) => g.options).find((x) => x.id === o.id)?.ingredients ?? [];
  const doAdd = async () => {
    const n = Number(qty);
    if (!picked) return setError(t("pack.restaurant.recipe.pickRequired"));
    if (!Number.isInteger(n) || n <= 0) return setError(t("serverErrors.recipe.qtyInvalid"));
    try {
      setLines(linesOf(await add.mutateAsync({ optionId: o.id, componentId: picked.id, qtyBase: BigInt(n) })));
      setPicked(null);
      setQty("");
      setError(undefined);
    } catch (err) {
      setError(serverFieldError(err).message);
    }
  };
  const doRemove = async (id: string) => {
    try {
      setLines(linesOf(await remove.mutateAsync(id)));
    } catch (err) {
      setError(serverFieldError(err).message);
    }
  };

  return (
    <Box borderTopWidth="1px" borderColor="border" pt="4">
      <Text fontWeight="semibold" textStyle="sm">
        {k("ingredients")}
      </Text>
      <Text textStyle="xs" color="ink.muted" mb="2">
        {k("ingredientsHint")}
      </Text>
      <Stack gap="1" mb="3" data-testid="option-ingredients">
        {lines.length === 0 && (
          <Text textStyle="sm" color="ink.muted">
            {k("noIngredients")}
          </Text>
        )}
        {lines.map((l) => (
          <Flex key={l.id} align="center" gap="2" textStyle="sm">
            <Text flex="1" truncate>
              {l.componentName}
            </Text>
            <Text color="ink.muted">{qtyText(l.qtyBase, l.unit, lang)}</Text>
            <Text color="ink.muted" minW="16" textAlign="end">
              {l.lineCost > 0n ? money(l.lineCost, lang) : "—"}
            </Text>
            <IconButton size="xs" variant="ghost" aria-label={k("removeIngredient", { name: l.componentName })} onClick={() => void doRemove(l.id)}>
              <Trash2Icon />
            </IconButton>
          </Flex>
        ))}
      </Stack>
      <Stack gap="2">
        <PickSearch<Product>
          value={picked?.id ?? ""}
          chosen={picked && <Text>{picked.name}</Text>}
          onPick={setPicked}
          search={searchIngredients}
          itemOf={(p) => ({ id: p.id, label: p.name, hint: p.sku })}
          queryKey={`option-ingredient-${o.id}`}
          placeholder={t("pack.restaurant.recipe.searchIngredient")}
          ariaLabel={k("ingredient")}
          empty={t("pack.restaurant.recipe.noIngredient")}
          invalid={!!error}
          testId="option-ingredient"
        />
        <HStack gap="2">
          <Input type="number" inputMode="numeric" min={1} maxW="28" value={qty} onChange={(e) => setQty(e.currentTarget.value)} aria-label={k("qty")} data-testid="option-ingredient-qty" />
          <Text textStyle="sm" color="ink.muted" flex="1">
            {unit ? k("perPortion", { unit }) : ""}
          </Text>
          <Button size="sm" variant="outline" onClick={() => void doAdd()} loading={add.isPending} data-testid="option-ingredient-add">
            + {k("addIngredient")}
          </Button>
        </HStack>
        {error && (
          <Text textStyle="xs" color="red.fg" role="alert">
            {error}
          </Text>
        )}
      </Stack>
    </Box>
  );
}
