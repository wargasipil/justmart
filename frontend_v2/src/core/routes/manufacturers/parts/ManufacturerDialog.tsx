import { SimpleGrid } from "@chakra-ui/react";
import { FormDialog } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { Manufacturer } from "@gen/inventory_iface/v1/manufacturer_pb";

import { serverFieldError } from "../../../lib/formErrors";
import { checkForm, fieldOf, fields, type FormErrors, formOf, readForm } from "../form";
import { useCreateManufacturer, useUpdateManufacturer } from "../queries";
import { friendly } from "../shared";
import { FormField } from "./FormField";

export interface ManufacturerDialogProps {
  open: boolean;
  onOpenChange(details: { open: boolean }): void;
  // editing is the manufacturer being edited; without it the dialog adds one.
  editing?: Manufacturer;
  // onSaved runs after a save went through (the list opens the new page).
  onSaved?(m: Manufacturer, added: boolean): void;
}

// ManufacturerDialog adds or edits a manufacturer (kit guidelines section 6,
// "Creating things"): six fields in a FormDialog, full screen on phones. Code
// and name are required (the server makes no code itself). A refusal from the
// server (code or name taken) shows under its field; any other failure is the
// dialog's own error toast.
export function ManufacturerDialog({ open, onOpenChange, editing, onSaved }: ManufacturerDialogProps) {
  const { t } = useTranslation();
  const [errors, setErrors] = useState<FormErrors>({});
  const create = useCreateManufacturer();
  const update = useUpdateManufacturer();
  const start = formOf(editing);
  const m = (k: string) => t(`inventory.manufacturers.${k}`);

  return (
    <FormDialog
      // A new key each time it opens, so the fields start from the right values.
      key={open ? (editing?.id ?? "new") : "closed"}
      open={open}
      onOpenChange={(d) => {
        if (!d.open) setErrors({});
        onOpenChange(d);
      }}
      title={editing ? m("editTitle") : m("addTitle")}
      description={editing ? undefined : t("v2.manufacturers.form.addDescription")}
      saveLabel={t("common.save")}
      cancelLabel={t("common.cancel")}
      failedTitle={t("v2.saveFailed")}
      onSubmit={async ({ data, form: el }) => {
        const form = readForm(data);
        const focus = (f: string) => (el.elements.namedItem(f) as HTMLElement | null)?.focus();
        const found = checkForm(form, t);
        setErrors(found);
        const first = fields.find((f) => found[f]);
        if (first) {
          focus(first);
          return false;
        }
        try {
          const saved = editing ? await update.mutateAsync({ id: editing.id, ...form }) : await create.mutateAsync(form);
          notify(
            editing
              ? t("v2.manufacturers.form.saved", { name: saved.name })
              : t("v2.manufacturers.form.added", { name: saved.name, code: saved.code }),
            "success",
          );
          onSaved?.(saved, !editing);
        } catch (err) {
          const fe = serverFieldError(err);
          const field = fieldOf(fe.field);
          if (!field) throw friendly(err);
          setErrors({ [field]: fe.message });
          focus(field);
          return false;
        }
      }}
    >
      <SimpleGrid columns={{ base: 1, md: 2 }} gap="4">
        <FormField
          name="code"
          label={m("code")}
          required
          defaultValue={start.code}
          hint={t("v2.manufacturers.form.codeHint")}
          error={errors.code}
        />
        <FormField name="name" label={m("name")} required defaultValue={start.name} error={errors.name} />
        <FormField name="phone" type="tel" label={m("phone")} defaultValue={start.phone} placeholder="021 …" error={errors.phone} />
        <FormField
          name="contactEmail"
          type="email"
          label={m("email")}
          defaultValue={start.contactEmail}
          placeholder={t("v2.manufacturers.form.emailPlaceholder")}
          error={errors.contactEmail}
        />
      </SimpleGrid>
      <FormField
        name="address"
        label={m("address")}
        multiline
        defaultValue={start.address}
        placeholder={t("v2.manufacturers.form.addressPlaceholder")}
      />
      <FormField name="note" label={m("note")} defaultValue={start.note} placeholder={m("notePlaceholder")} />
    </FormDialog>
  );
}
