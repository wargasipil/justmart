import { Heading, Input, type InputProps, SimpleGrid } from "@chakra-ui/react";
import { FormDialog } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { Supplier } from "@gen/inventory_iface/v1/supplier_pb";

import { errorCode } from "../../../lib/errors";
import { serverFieldError } from "../../../lib/formErrors";
import { FormField } from "./FormField";

// The Justmart supplier: code, name, phone, email, address and the bank
// account (bank, number, holder). The kit example's city and payment term
// (termin) have no field on the server, so they are not asked.
export const fields = ["code", "name", "phone", "contactEmail", "address", "bankName", "bankAccountNumber", "bankAccountHolder"] as const;
type Field = (typeof fields)[number];
export type SupForm = Record<Field, string>;
type Errors = Partial<Record<Field, string>>;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^[0-9 +()-]+$/;

export interface SupplierDialogProps {
  open: boolean;
  onOpenChange(details: { open: boolean }): void;
  // editing is the supplier being edited; without it the dialog adds one.
  editing?: Supplier;
  // onSave sends the form; the dialog closes when it resolves.
  onSave(form: SupForm): Promise<unknown>;
}

// SupplierDialog adds or edits a supplier (kit guidelines, "Creating
// things"): eight short fields, the bank account under a small heading. The
// code and the name are required (the server keeps both unique and answers a
// clash on the field).
export function SupplierDialog({ open, onOpenChange, editing, onSave }: SupplierDialogProps) {
  const { t } = useTranslation();
  const [errors, setErrors] = useState<Errors>({});
  const input = (name: Field, extra: InputProps = {}) => <Input name={name} defaultValue={editing?.[name]} {...extra} />;
  const label = (k: string) => t(`inventory.suppliers.${k}`);

  const check = (form: SupForm): Errors => {
    const e: Errors = {};
    if (form.code === "") e.code = t("validation.required");
    if (form.name === "") e.name = t("validation.required");
    if (form.contactEmail !== "" && !EMAIL.test(form.contactEmail)) e.contactEmail = t("validation.email");
    if (form.phone !== "" && !PHONE.test(form.phone)) e.phone = t("v2.suppliers.form.phoneInvalid");
    return e;
  };

  return (
    <FormDialog
      key={open ? (editing?.id ?? "new") : "closed"}
      open={open}
      onOpenChange={(d) => {
        if (!d.open) setErrors({});
        onOpenChange(d);
      }}
      title={editing ? t("inventory.suppliers.editTitle") : t("inventory.suppliers.addTitle")}
      description={editing ? undefined : t("v2.suppliers.form.addDescription")}
      saveLabel={t("common.save")}
      cancelLabel={t("common.cancel")}
      size="lg"
      onSubmit={async ({ data, form: el }) => {
        const form = Object.fromEntries(fields.map((f) => [f, String(data.get(f) ?? "").trim()])) as SupForm;
        const found = check(form);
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
        if (fe.field === "code" || fe.field === "name") {
          setErrors({ [fe.field]: fe.message });
          return;
        }
        notify.failed({ title: t("v2.saveFailed"), description: fe.message, code: errorCode(err), error: err });
      }}
    >
      <SimpleGrid columns={{ base: 1, md: 2 }} gap="4">
        <FormField label={label("code")} required error={errors.code}>
          {input("code", { fontFamily: "mono", autoComplete: "off" })}
        </FormField>
        <FormField label={label("name")} required error={errors.name}>
          {input("name")}
        </FormField>
        <FormField label={label("phone")} error={errors.phone}>
          {input("phone", { type: "tel", placeholder: "021 …" })}
        </FormField>
        <FormField label={label("email")} error={errors.contactEmail}>
          {input("contactEmail", { type: "email" })}
        </FormField>
      </SimpleGrid>
      <FormField label={label("address")}>{input("address")}</FormField>
      <Heading as="h3" textStyle="sm" fontWeight="semibold" color="ink" mt="2">
        {label("bankInfo")}
      </Heading>
      <SimpleGrid columns={{ base: 1, md: 3 }} gap="4">
        <FormField label={label("bankName")}>{input("bankName")}</FormField>
        <FormField label={label("bankAccountNumber")}>{input("bankAccountNumber", { inputMode: "numeric" })}</FormField>
        <FormField label={label("bankAccountHolder")}>{input("bankAccountHolder")}</FormField>
      </SimpleGrid>
    </FormDialog>
  );
}
