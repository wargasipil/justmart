import { Input, SimpleGrid, Textarea } from "@chakra-ui/react";
import { FormDialog } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { Customer } from "@gen/customer_iface/v1/customer_pb";

import { errorCode } from "../../../lib/errors";
import { serverFieldError } from "../../../lib/formErrors";
import { FormField } from "../../suppliers/parts/FormField";

// The Justmart customer: name, phone, address and a note. The kit example's
// BPJS and NPWP numbers were removed from the server (customer.proto reserves
// their fields), so they are not asked.
export const fields = ["name", "phone", "address", "notes"] as const;
type Field = (typeof fields)[number];
export type CustForm = Record<Field, string>;
type Errors = Partial<Record<Field, string>>;

const PHONE = /^[0-9 +()-]+$/;

export interface CustomerDialogProps {
  open: boolean;
  onOpenChange(details: { open: boolean }): void;
  editing?: Customer;
  // initialName fills the name of a NEW customer (e.g. what was typed in a
  // search that found no one); title/description replace the dialog's words
  // (the prescription form calls it "Pasien baru").
  initialName?: string;
  // initialPhone fills the phone of a NEW customer (the Kasir's picker passes
  // a typed number here).
  initialPhone?: string;
  title?: string;
  description?: string;
  onSave(form: CustForm): Promise<unknown>;
}

// CustomerDialog adds or edits a customer: four fields in a dialog, full
// screen on phones. Only the name is required.
export function CustomerDialog({ open, onOpenChange, editing, initialName, initialPhone, title, description, onSave }: CustomerDialogProps) {
  const { t } = useTranslation();
  const [errors, setErrors] = useState<Errors>({});

  return (
    <FormDialog
      key={open ? (editing?.id ?? "new") : "closed"}
      open={open}
      onOpenChange={(d) => {
        if (!d.open) setErrors({});
        onOpenChange(d);
      }}
      title={title ?? (editing ? t("customers.editTitle") : t("customers.addTitle"))}
      description={description ?? (editing ? undefined : t("v2.customers.form.addDescription"))}
      saveLabel={t("common.save")}
      cancelLabel={t("common.cancel")}
      onSubmit={async ({ data, form: el }) => {
        const form = Object.fromEntries(fields.map((f) => [f, String(data.get(f) ?? "").trim()])) as CustForm;
        const found: Errors = {};
        if (form.name === "") found.name = t("validation.required");
        if (form.phone !== "" && !PHONE.test(form.phone)) found.phone = t("v2.customers.form.phoneInvalid");
        setErrors(found);
        const first = fields.find((f) => found[f]);
        if (first) {
          (el.elements.namedItem(first) as HTMLElement | null)?.focus();
          return false;
        }
        await onSave(form);
      }}
      onError={(err) => {
        const fe = serverFieldError(err);
        if (fe.field === "name") {
          setErrors({ name: fe.message });
          return;
        }
        notify.failed({ title: t("v2.saveFailed"), description: fe.message, code: errorCode(err), error: err });
      }}
    >
      <FormField label={t("customers.name")} required error={errors.name}>
        <Input name="name" defaultValue={editing?.name ?? initialName} />
      </FormField>
      <SimpleGrid columns={{ base: 1, md: 2 }} gap="4">
        <FormField label={t("customers.phone")} error={errors.phone}>
          <Input name="phone" type="tel" defaultValue={editing?.phone ?? initialPhone} placeholder="08…" />
        </FormField>
        <FormField label={t("customers.address")}>
          <Input name="address" defaultValue={editing?.address} />
        </FormField>
      </SimpleGrid>
      <FormField label={t("customers.notes")} hint={t("v2.customers.form.notesHint")}>
        <Textarea name="notes" defaultValue={editing?.notes} rows={2} autoresize />
      </FormField>
    </FormDialog>
  );
}
