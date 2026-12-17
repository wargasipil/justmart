import { chakra, IconButton, Input, InputGroup, SimpleGrid } from "@chakra-ui/react";
import { icons, MoneyInput } from "@wargasipil/san-ui-kit";
import { useTranslation } from "react-i18next";

import type { FormErrors } from "./checks";
import { FormField } from "./FormField";
import { wholeNumber, type UnitLine } from "./form";
import { PriceHint } from "./PriceHint";

// The row's columns: unit, contains, selling price, remove.
export const unitColumns = { base: "1fr 1fr auto", md: "10rem 11rem 1fr 2.5rem" };

export interface BaseRowProps {
  name: string;
  price: number | null;
  errors: FormErrors;
  phone: boolean;
  cost: number;
  onChange(change: { baseUnit?: string; basePrice?: number | null }): void;
}

// BaseRow is the first row: the base unit stock is counted in ("tablet") and
// its selling price.
export function BaseRow({ name, price, errors, phone, cost, onChange }: BaseRowProps) {
  const { t } = useTranslation();
  const row = t("v2.products.form.unitRow", { n: 1 });
  return (
    <SimpleGrid templateColumns={unitColumns} gap="3" alignItems="start">
      <FormField label={`${t("inventory.products.unit")}, ${row}`} srOnly={!phone} error={errors["base.name"]}>
        <Input name="unit" value={name} onChange={(e) => onChange({ baseUnit: e.target.value })} placeholder={t("v2.products.form.unitPlaceholder")} />
      </FormField>
      <chakra.span display="flex" alignItems="center" alignSelf={{ base: "end", md: "start" }} minH="10" color="ink.muted" textStyle="sm">
        {t("v2.products.form.baseUnitTag")}
      </chakra.span>
      <chakra.div gridColumn={{ base: "1 / -1", md: "auto" }} gridRow={{ base: "2", md: "auto" }}>
        <FormField label={`${t("inventory.products.unitSellPrice")}, ${row}`} srOnly={!phone} error={errors["base.price"]}>
          <MoneyInput name="unitPrice" value={price} onValueChange={({ value }) => onChange({ basePrice: value })} />
        </FormField>
        <PriceHint cost={cost} sell={price} onPrice={(p) => onChange({ basePrice: p })} />
      </chakra.div>
      <span />
    </SimpleGrid>
  );
}

export interface UnitRowProps {
  unit: UnitLine;
  // index is the row's place among ALL rows (the base unit is row 1).
  index: number;
  baseName: string;
  errors: FormErrors;
  phone: boolean;
  // reference cost per BASE unit.
  cost: number;
  onChange(change: Partial<Omit<UnitLine, "key">>): void;
  onRemove(): void;
}

// UnitRow is one larger unit (box, strip): its name, how many BASE units it
// holds (Justmart's factor), and its own selling price; it can be removed
// (the server then deactivates it; sales history keeps it).
export function UnitRow({ unit, index, baseName, errors, phone, cost, onChange, onRemove }: UnitRowProps) {
  const { t } = useTranslation();
  const at = `unit.${unit.key}`;
  const row = t("v2.products.form.unitRow", { n: index + 1 });
  const factor = wholeNumber(unit.factor) ?? 0;
  return (
    <SimpleGrid templateColumns={unitColumns} gap="3" alignItems="start">
      <FormField label={`${t("inventory.products.unit")}, ${row}`} srOnly={!phone} error={errors[`${at}.name`]}>
        <Input value={unit.name} onChange={(e) => onChange({ name: e.target.value })} placeholder={t("v2.products.form.packPlaceholder")} />
      </FormField>
      <FormField label={`${t("v2.products.form.contains")}, ${row}`} srOnly={!phone} error={errors[`${at}.factor`]}>
        <InputGroup endElement={<chakra.span textStyle="sm">{baseName.trim().toLocaleLowerCase()}</chakra.span>}>
          <Input inputMode="numeric" value={unit.factor} onChange={(e) => onChange({ factor: e.target.value })} />
        </InputGroup>
      </FormField>
      <chakra.div gridColumn={{ base: "1 / -1", md: "auto" }} gridRow={{ base: "2", md: "auto" }}>
        <FormField label={`${t("inventory.products.unitSellPrice")}, ${row}`} srOnly={!phone} error={errors[`${at}.price`]}>
          <MoneyInput value={unit.price} onValueChange={({ value }) => onChange({ price: value })} />
        </FormField>
        <PriceHint cost={cost * factor} sell={unit.price} onPrice={(p) => onChange({ price: p })} />
      </chakra.div>
      <IconButton variant="ghost" color="ink.muted" aria-label={t("v2.products.form.removeUnit", { name: unit.name || row })} onClick={onRemove}>
        <icons.delete />
      </IconButton>
    </SimpleGrid>
  );
}
