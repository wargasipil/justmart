import { Button, chakra, SimpleGrid, Stack, Text, useBreakpointValue } from "@chakra-ui/react";
import { FormPage, icons } from "@wargasipil/san-ui-kit";
import { useTranslation } from "react-i18next";

import { errorsIn } from "./checks";
import { addUnit, changeUnit, removeUnit } from "./form";
import type { SectionProps } from "./props";
import { BaseRow, unitColumns, UnitRow } from "./UnitRow";

// UnitsSection is "Satuan & harga": the column headings, the base unit row,
// one row per larger unit, and "Tambah satuan". Stock is counted in the base
// unit; a larger unit holds a number of base units (the old form's factor).
export function UnitsSection({ form, onChange, errors, cost }: SectionProps) {
  const { t } = useTranslation();
  const phone = useBreakpointValue({ base: true, md: false }, { ssr: false }) ?? false;
  const heading = (text: string) => (
    <chakra.span textStyle="xs" fontWeight="semibold" color="ink.muted" textTransform="uppercase" letterSpacing="wide">
      {text}
    </chakra.span>
  );
  return (
    <FormPage.Section id="units" title={t("v2.products.form.sec.units")} errors={errorsIn(errors, "units")}>
      <Stack gap="3">
        <Text textStyle="sm" color="ink.muted">
          {t("v2.products.form.unitsHint")}
        </Text>
        {!phone && (
          <SimpleGrid templateColumns={unitColumns} gap="3" aria-hidden pb="1" borderBottomWidth="1px" borderColor="border">
            {heading(t("inventory.products.unit"))}
            {heading(t("v2.products.form.contains"))}
            {heading(t("inventory.products.unitSellPrice"))}
          </SimpleGrid>
        )}
        <BaseRow
          name={form.baseUnit}
          price={form.basePrice}
          errors={errors}
          phone={phone}
          cost={cost}
          onChange={(change) => onChange({ ...form, ...change })}
        />
        {form.units.map((u, i) => (
          <UnitRow
            key={u.key}
            unit={u}
            index={i + 1}
            baseName={form.baseUnit}
            errors={errors}
            phone={phone}
            cost={cost}
            onChange={(change) => onChange(changeUnit(form, u.key, change))}
            onRemove={() => onChange(removeUnit(form, u.key))}
          />
        ))}
        <Button variant="outline" w="full" onClick={() => onChange(addUnit(form))}>
          <icons.add />
          {t("inventory.products.addUnit")}
        </Button>
      </Stack>
    </FormPage.Section>
  );
}
