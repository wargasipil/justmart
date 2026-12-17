import { Box, Field, Grid, IconButton, NativeSelect, Text } from "@chakra-ui/react";
import { icons, MoneyInput } from "@wargasipil/san-ui-kit";
import { useTranslation } from "react-i18next";

import { type AgrLine, type Conflict, lastBuyOf, type LineErrors } from "../form";
import { K, money, periodText, useLang } from "../words";

export interface LineRowProps {
  n: number;
  line: AgrLine;
  errors: LineErrors;
  // lastPerBase is what the shop last paid this supplier per base unit (none: never).
  lastPerBase?: bigint;
  cols: Record<string, string>;
  onChange(change: Partial<AgrLine>): void;
  onRemove(): void;
}

// LineRow is one product of the form (kit LineRow): its name and SKU with
// "terakhir beli Rp X" (in the chosen unit) under it when known, the unit
// (the product's purchase units), the agreed price and a remove button. A
// conflict (the same product and unit twice, or an active agreement the
// supplier already has) shows in red under the line.
export function LineRow({ n, line, errors, lastPerBase, cols, onChange, onRemove }: LineRowProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const unit = line.units.find((u) => u.id === line.unitId);
  const last = unit ? lastBuyOf(lastPerBase, unit.factor) : null;
  const conflictText = (c: Conflict) =>
    c.kind === "line" ? t(`${K}form.dupLine`, { n: c.n }) : t(`${K}form.existsUntil`, { period: periodText(t, c, lang) });

  return (
    <Box py="3" borderBottomWidth="1px" borderColor="border" data-testid={`agr-line-${n}`}>
      <Grid templateColumns={cols} gap="3" alignItems="center">
        <Box minW="0">
          <Text textStyle="sm" truncate>
            {line.name}
          </Text>
          <Text textStyle="xs" color="ink.muted">
            <Text as="span" fontFamily="mono">
              {line.sku}
            </Text>
            {last !== null && ` · ${t(`${K}form.lastHint`, { price: money(last, lang) })}`}
          </Text>
        </Box>
        <Field.Root invalid={!!errors.unit}>
          {line.units.length > 0 ? (
            <NativeSelect.Root size="sm">
              <NativeSelect.Field
                value={line.unitId}
                aria-label={t(`${K}form.lineLabel`, { n, what: t("inventory.priceAgreements.unit") })}
                onChange={(e) => onChange({ unitId: e.target.value })}
                data-testid={`agr-line-${n}-unit`}
              >
                {line.units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.factor > 1n ? `${u.name} ×${u.factor}` : u.name}
                  </option>
                ))}
              </NativeSelect.Field>
              <NativeSelect.Indicator />
            </NativeSelect.Root>
          ) : (
            <Text textStyle="xs" color="red.fg">
              {t(`${K}form.noUnits`)}
            </Text>
          )}
          <Field.ErrorText>{t(`${K}form.unitMissing`)}</Field.ErrorText>
        </Field.Root>
        <Field.Root invalid={!!errors.price}>
          <MoneyInput
            size="sm"
            value={line.price}
            onValueChange={({ value }) => onChange({ price: value })}
            aria-label={t(`${K}form.lineLabel`, { n, what: t(`${K}col.price`) })}
            data-testid={`agr-line-${n}-price`}
          />
          <Field.ErrorText>{t(`${K}form.priceMissing`)}</Field.ErrorText>
        </Field.Root>
        <IconButton
          size="sm"
          variant="ghost"
          color="ink.muted"
          aria-label={t(`${K}form.removeLine`, { n })}
          onClick={onRemove}
          data-testid={`agr-line-${n}-remove`}
        >
          <icons.delete />
        </IconButton>
      </Grid>
      {errors.conflict && (
        <Text textStyle="sm" color="red.fg" mt="1.5" role="alert" data-testid={`agr-line-${n}-conflict`}>
          {conflictText(errors.conflict)}
        </Text>
      )}
    </Box>
  );
}
