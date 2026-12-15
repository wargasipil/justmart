import { Box, Field, Flex, Grid, Input, NativeSelect, Stack, Switch, Text } from "@chakra-ui/react";
import { DatePicker, FormPage, fromIsoDate, MoneyInput, toDateValue } from "@wargasipil/san-ui-kit";
import { useTranslation } from "react-i18next";

import type { Warehouse } from "@gen/warehouse_iface/v1/warehouse_pb";

import { SupplierSearch } from "../../priceAgreements/parts/SupplierSearch";
import { type PoErrors, type PoForm, totalsOf } from "../model/lines";
import { useSupplierNames } from "../queries";
import { K, money, useLang } from "../words";

const dateValue = (iso: string) => {
  const d = iso ? fromIsoDate(iso) : null;
  return d ? toDateValue(d) : null;
};

export interface HeadSectionProps {
  form: PoForm;
  errors: PoErrors;
  editing: boolean;
  warehouses: readonly Warehouse[];
  serverSupplier?: string;
  onSupplier(id: string): void;
  onChange(change: Partial<PoForm>): void;
}

// HeadSection is the top of the form: the supplier (searched; fixed once the
// order exists), the warehouse the goods go to (fixed once it exists: the
// order is stamped with it), the payment due day, the supplier's invoice
// number and day, and a note.
export function HeadSection({ form, errors, editing, warehouses, serverSupplier, onSupplier, onChange }: HeadSectionProps) {
  const { t } = useTranslation();
  const supplier = useSupplierNames(editing ? [form.supplierId] : []).data?.get(form.supplierId);
  const warehouse = warehouses.find((w) => w.id === form.warehouseId);
  const n = [errors.supplier || serverSupplier, errors.warehouse, errors.dueBeforeInvoice].filter(Boolean).length;
  return (
    <FormPage.Section id="order" title={t(`${K}form.secOrder`)} errors={n}>
      <Grid templateColumns={{ base: "1fr", md: "2fr 1.4fr 1.4fr" }} gap="4">
        <Field.Root required invalid={!!errors.supplier || !!serverSupplier}>
          <Field.Label>
            {t("purchasing.supplier")}
            <Field.RequiredIndicator />
          </Field.Label>
          {editing ? (
            <Stack gap="0.5">
              <Text textStyle="sm" py="2">
                {supplier?.name ?? "…"}
              </Text>
              <Field.HelperText>{t("purchasing.supplierLocked")}</Field.HelperText>
            </Stack>
          ) : (
            <SupplierSearch value={form.supplierId} onChange={onSupplier} invalid={!!errors.supplier} testId="po-supplier" />
          )}
          <Field.ErrorText>{serverSupplier ?? t(`${K}form.required`)}</Field.ErrorText>
        </Field.Root>
        <Field.Root required invalid={!!errors.warehouse}>
          <Field.Label>
            {t(`${K}form.warehouse`)}
            <Field.RequiredIndicator />
          </Field.Label>
          {editing ? (
            <Text textStyle="sm" py="2">
              {warehouse?.name ?? "…"}
            </Text>
          ) : (
            <NativeSelect.Root>
              <NativeSelect.Field value={form.warehouseId} onChange={(e) => onChange({ warehouseId: e.target.value })} data-testid="po-warehouse">
                <option value="">{t(`${K}form.warehousePick`)}</option>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </NativeSelect.Field>
              <NativeSelect.Indicator />
            </NativeSelect.Root>
          )}
          <Field.ErrorText>{t(`${K}form.required`)}</Field.ErrorText>
        </Field.Root>
        <Field.Root invalid={!!errors.dueBeforeInvoice}>
          <Field.Label>{t("purchasing.dueAt")}</Field.Label>
          <DatePicker value={dateValue(form.dueAt)} onValueChange={({ iso }) => onChange({ dueAt: iso ?? "" })} label={t("purchasing.dueAt")} />
          <Field.ErrorText>{t(`${K}form.dueBeforeInvoice`)}</Field.ErrorText>
        </Field.Root>
      </Grid>
      <Grid templateColumns={{ base: "1fr", md: "1fr 1fr 2fr" }} gap="4" mt="4">
        <Field.Root>
          <Field.Label>{t("purchasing.invoiceNo")}</Field.Label>
          <Input value={form.invoiceNo} onChange={(e) => onChange({ invoiceNo: e.target.value })} data-testid="po-invoice" />
        </Field.Root>
        <Field.Root>
          <Field.Label>{t("purchasing.invoiceDate")}</Field.Label>
          <DatePicker value={dateValue(form.invoiceDate)} onValueChange={({ iso }) => onChange({ invoiceDate: iso ?? "" })} label={t("purchasing.invoiceDate")} />
        </Field.Root>
        <Field.Root>
          <Field.Label>{t("purchasing.note")}</Field.Label>
          <Input value={form.note} onChange={(e) => onChange({ note: e.target.value })} />
        </Field.Root>
      </Grid>
    </FormPage.Section>
  );
}

// CostSection is "Diskon & PPN": the cart discount, PPN on or off with its
// rate, and the order's total the server will compute.
export function CostSection({ form, errors, onChange }: { form: PoForm; errors: PoErrors; onChange(change: Partial<PoForm>): void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const tot = totalsOf(form);
  const row = (label: string, value: string, strong = false) => (
    <Flex justify="space-between" gap="3">
      <Text textStyle={strong ? "md" : "sm"} fontWeight={strong ? "bold" : "normal"} color={strong ? "ink" : "ink.muted"}>
        {label}
      </Text>
      <Text textStyle={strong ? "md" : "sm"} fontWeight={strong ? "bold" : "normal"} fontVariantNumeric="tabular-nums">
        {value}
      </Text>
    </Flex>
  );
  return (
    <FormPage.Section id="costs" title={t(`${K}form.secCosts`)} errors={errors.ppnRate ? 1 : 0}>
      <Grid templateColumns={{ base: "1fr", md: "1fr 1fr" }} gap="6">
        <Stack gap="4">
          <Field.Root>
            <Field.Label>{t("purchasing.cartDiscount")}</Field.Label>
            <MoneyInput value={form.cartDiscount} onValueChange={({ value }) => onChange({ cartDiscount: value })} data-testid="po-cart-discount" />
          </Field.Root>
          <Flex gap="4" align="flex-end" wrap="wrap">
            <Switch.Root checked={form.ppnEnabled} onCheckedChange={({ checked }) => onChange({ ppnEnabled: checked })} data-testid="po-ppn">
              <Switch.HiddenInput />
              <Switch.Control />
              <Switch.Label>{t("purchasing.ppnEnabled")}</Switch.Label>
            </Switch.Root>
            {form.ppnEnabled && (
              <Field.Root invalid={!!errors.ppnRate} w="32">
                <Field.Label>{t("purchasing.ppnRate")}</Field.Label>
                <Input
                  inputMode="numeric"
                  value={String(form.ppnRate)}
                  onChange={(e) => onChange({ ppnRate: Number(e.target.value.replace(/\D/g, "") || 0) })}
                />
                <Field.ErrorText>{t(`${K}form.ppnError`)}</Field.ErrorText>
              </Field.Root>
            )}
          </Flex>
        </Stack>
        <Box borderWidth="1px" borderColor="border" rounded="md" p="3">
          <Stack gap="2">
            {row(t("purchasing.subtotal"), money(tot.subtotal, lang))}
            {tot.cartDiscount > 0 && row(t("purchasing.cartDiscount"), `−${money(tot.cartDiscount, lang)}`)}
            {form.ppnEnabled && row(t(`${K}ppnOf`, { rate: form.ppnRate }), money(tot.ppn, lang))}
            <Box borderTopWidth="1px" borderColor="border" pt="2">
              {row(t("purchasing.total"), money(tot.total, lang), true)}
            </Box>
          </Stack>
        </Box>
      </Grid>
    </FormPage.Section>
  );
}
