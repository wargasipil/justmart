import { Field, Input, SimpleGrid } from "@chakra-ui/react";
import { DatePicker, FormDialog, fromIsoDate, MoneyInput, toDateValue } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { PriceAgreement } from "@gen/inventory_iface/v1/price_agreement_pb";

import { errorCode } from "../../../lib/errors";
import { serverFieldError } from "../../../lib/formErrors";
import { checkEdit, type EditForm } from "../form";
import { useUpdateAgreement } from "../queries";
import { K } from "../words";

export interface EditDialogProps {
  a: PriceAgreement;
  name: string;
  supplier: string;
  open: boolean;
  onOpenChange(details: { open: boolean }): void;
}

const dateValue = (iso: string) => {
  const d = iso ? fromIsoDate(iso) : null;
  return d ? toDateValue(d) : null;
};

// EditDialog is the row's "Ubah": the agreed price, the period and the note.
// The supplier, product and unit stay (a different pair is a new agreement).
// Checks before sending: price above 0, the end not before the start.
export function EditDialog({ a, name, supplier, open, onOpenChange }: EditDialogProps) {
  const { t } = useTranslation();
  const update = useUpdateAgreement();
  const [form, setForm] = useState<EditForm>({ price: Number(a.price), from: a.validFrom, until: a.validUntil, note: a.note });
  const [tried, setTried] = useState(false);
  const [serverUntil, setServerUntil] = useState<string>();
  const errors = tried ? checkEdit(form) : {};
  const untilError = errors.until ? t(`${K}form.untilBefore`) : serverUntil;

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t(`${K}edit.title`)}
      description={t(`${K}edit.description`, { name, unit: a.unitName, supplier })}
      saveLabel={t("common.save")}
      cancelLabel={t("common.cancel")}
      onSubmit={async () => {
        setTried(true);
        setServerUntil(undefined);
        if (Object.keys(checkEdit(form)).length > 0) return false;
        await update.mutateAsync({
          id: a.id,
          productUnitId: a.productUnitId,
          price: BigInt(Math.round(form.price ?? 0)),
          validFrom: form.from,
          validUntil: form.until,
          note: form.note.trim(),
        });
        notify(t(`${K}edit.saved`, { name }), "success");
      }}
      onError={(err) => {
        const fe = serverFieldError(err);
        if (fe.field === "validUntil") {
          setServerUntil(fe.message);
          return;
        }
        notify.failed({ title: t("v2.saveFailed"), description: fe.message, code: errorCode(err), error: err });
      }}
    >
      <Field.Root required invalid={!!errors.price}>
        <Field.Label>
          {t("inventory.priceAgreements.pricePerUnit")} · {a.unitName}
          <Field.RequiredIndicator />
        </Field.Label>
        <MoneyInput value={form.price} onValueChange={({ value }) => setForm({ ...form, price: value })} data-testid="edit-price" />
        <Field.ErrorText>{t(`${K}edit.priceMissing`)}</Field.ErrorText>
      </Field.Root>
      <SimpleGrid columns={{ base: 1, md: 2 }} gap="4">
        <Field.Root>
          <Field.Label>{t("inventory.priceAgreements.validFrom")}</Field.Label>
          <DatePicker
            value={dateValue(form.from)}
            onValueChange={({ iso }) => setForm({ ...form, from: iso ?? "" })}
            data-testid="edit-from"
          />
        </Field.Root>
        <Field.Root invalid={!!untilError}>
          <Field.Label>{t("inventory.priceAgreements.validUntil")}</Field.Label>
          <DatePicker
            value={dateValue(form.until)}
            onValueChange={({ iso }) => setForm({ ...form, until: iso ?? "" })}
            min={dateValue(form.from)}
            invalid={!!untilError}
            data-testid="edit-until"
          />
          {untilError ? <Field.ErrorText>{untilError}</Field.ErrorText> : <Field.HelperText>{t(`${K}form.untilHint`)}</Field.HelperText>}
        </Field.Root>
      </SimpleGrid>
      <Field.Root>
        <Field.Label>{t("inventory.priceAgreements.note")}</Field.Label>
        <Input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
      </Field.Root>
    </FormDialog>
  );
}
