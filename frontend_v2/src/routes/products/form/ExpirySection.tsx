import { Field, Input, NativeSelect, SimpleGrid, Stack, Switch, Text } from "@chakra-ui/react";
import { FormPage } from "@wargasipil/san-ui-kit";
import { useTranslation } from "react-i18next";

import { ExpiryDefault } from "@gen/inventory_iface/v1/product_pb";

import { categoryPath } from "../categories";
import { errorsIn } from "./checks";
import { FormField } from "./FormField";
import type { SectionProps } from "./props";

// ExpirySection is the last card (the kit's "Label & barcode" place): in
// pharmacy mode "Perlu resep" first (it follows the category until flipped,
// as in the kit), then how a new lot's expiry is filled in when goods are
// received (the old ProductExpiryDefaultField): typed from the pack, N
// months after receiving, or none.
export function ExpirySection({ form, onChange, errors, categories, pharmacy }: SectionProps) {
  const { t } = useTranslation();
  const set = (change: Partial<typeof form>) => onChange({ ...form, ...change });
  const months = form.expiryDefault === ExpiryDefault.MONTHS;
  const rxHint = form.rxSet
    ? t("v2.products.form.rxOwn")
    : form.categoryId
      ? t("v2.products.form.rxFollows", { name: categoryPath(categories, form.categoryId) })
      : t("v2.products.form.rxNoCategory");
  const title = t(pharmacy ? "v2.products.form.sec.rxExpiry" : "v2.products.form.sec.expiry");
  return (
    <FormPage.Section id="expiry" title={title} errors={errorsIn(errors, "expiry")}>
      <Stack gap="4">
        {pharmacy && (
          <Field.Root>
            <Switch.Root colorPalette="brand" checked={form.rx} onCheckedChange={(e) => set({ rx: e.checked, rxSet: true })}>
              <Switch.HiddenInput />
              <Switch.Control>
                <Switch.Thumb />
              </Switch.Control>
              <Switch.Label>{t("inventory.products.prescriptionRequired")}</Switch.Label>
            </Switch.Root>
            <Field.HelperText>{rxHint}</Field.HelperText>
          </Field.Root>
        )}
        <SimpleGrid columns={{ base: 1, md: months ? 2 : 1 }} gap="4">
          <FormField label={t("inventory.products.expiryDefault")}>
            <NativeSelect.Root>
              <NativeSelect.Field
                name="expiryDefault"
                value={String(form.expiryDefault)}
                onChange={(e) => set({ expiryDefault: Number(e.target.value) as ExpiryDefault })}
              >
                <option value={ExpiryDefault.MANUAL}>{t("inventory.products.expiryDefaultManual")}</option>
                <option value={ExpiryDefault.MONTHS}>{t("inventory.products.expiryDefaultMonths")}</option>
                <option value={ExpiryDefault.NONE}>{t("inventory.products.expiryDefaultNone")}</option>
              </NativeSelect.Field>
              <NativeSelect.Indicator />
            </NativeSelect.Root>
          </FormField>
          {months && (
            <FormField label={t("inventory.products.expiryDefaultMonthsLabel")} required error={errors.expiryMonths}>
              <Input
                name="expiryDefaultMonths"
                inputMode="numeric"
                value={form.expiryMonths}
                onChange={(e) => set({ expiryMonths: e.target.value })}
              />
            </FormField>
          )}
        </SimpleGrid>
        {months && (
          <Text textStyle="xs" color="ink.muted">
            {t("inventory.products.expiryDefaultHelp")}
          </Text>
        )}
        {pharmacy && form.rx && form.expiryDefault !== ExpiryDefault.MANUAL && (
          <Text textStyle="xs" color="orange.fg">
            {t("inventory.products.expiryDefaultRxNote")}
          </Text>
        )}
      </Stack>
    </FormPage.Section>
  );
}
