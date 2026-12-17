import { Grid, Text } from "@chakra-ui/react";
import { FormPage } from "@wargasipil/san-ui-kit";
import { useTranslation } from "react-i18next";

import type { Product } from "@gen/inventory_iface/v1/product_pb";

import { addLine, type AgrErrors, type AgrForm, buyUnits, lineErrors, removeLine, setLine } from "../form";
import { K } from "../words";
import { LineRow } from "./LineRow";
import { ProductSearch } from "./ProductSearch";

export interface LinesSectionProps {
  form: AgrForm;
  // errors are the ones to show: conflicts at once, the rest after Save.
  errors: AgrErrors;
  // serverError is the server's sentence for a refused line (the batch call
  // does not say which line).
  serverError?: string;
  lastBuys: Map<string, bigint>;
  onChange(form: AgrForm): void;
}

const cols = { base: "minmax(0, 1fr) 6.5rem", md: "minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1.4fr) auto" };

// LinesSection is "Obat · n" (kit LinesSection): the search / scan box on
// top, then a line per product and unit with the agreed price. On phones a
// line wraps to two rows (name and unit, then the price and remove).
export function LinesSection({ form, errors, serverError, lastBuys, onChange }: LinesSectionProps) {
  const { t } = useTranslation();
  const add = (p: Product) => onChange(addLine(form, { id: p.id, name: p.name, sku: p.sku, units: buyUnits(p.units) }));
  return (
    <FormPage.Section id="lines" title={t(`${K}form.secLines`, { n: form.lines.length })} errors={lineErrors(errors) + (serverError ? 1 : 0)}>
      <ProductSearch onAdd={add} />
      {form.lines.length > 0 && (
        <Grid templateColumns={cols} gap="3" hideBelow="md" py="2" borderBottomWidth="1px" borderColor="border">
          {[t(`${K}col.product`), t("inventory.priceAgreements.unit"), t(`${K}col.price`)].map((k) => (
            <Text key={k} textStyle="xs" fontWeight="semibold" color="ink.muted" textTransform="uppercase">
              {k}
            </Text>
          ))}
        </Grid>
      )}
      {form.lines.map((l, i) => (
        <LineRow
          key={l.key}
          n={i + 1}
          line={l}
          errors={errors.lines[l.key] ?? {}}
          lastPerBase={lastBuys.get(l.productId)}
          cols={cols}
          onChange={(change) => onChange(setLine(form, l.key, change))}
          onRemove={() => onChange(removeLine(form, l.key))}
        />
      ))}
      {errors.noLines && (
        <Text textStyle="sm" color="red.fg" mt="2">
          {t(`${K}form.noLines`)}
        </Text>
      )}
      {serverError && (
        <Text textStyle="sm" color="red.fg" mt="2" role="alert">
          {serverError}
        </Text>
      )}
    </FormPage.Section>
  );
}
