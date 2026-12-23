import { Input, SimpleGrid, Textarea } from "@chakra-ui/react";
import { FormDialog } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { Warehouse } from "@gen/warehouse_iface/v1/warehouse_pb";

import { errorCode } from "../../../lib/errors";
import { serverFieldError } from "../../../lib/formErrors";
import { FormField } from "../../suppliers/parts/FormField";
import { checkForm, type FormErrors, readForm, type WarehouseForm } from "../model";

export interface WarehouseDialogProps {
  open: boolean;
  onOpenChange(details: { open: boolean }): void;
  // editing is the warehouse being edited; without it the dialog adds one.
  editing?: Warehouse;
  onSave(form: WarehouseForm): Promise<unknown>;
}

const fields = ["code", "name", "phone", "address"] as const;

// WarehouseDialog adds or edits a warehouse (the kit example's AddDialog, kit
// FormDialog; full screen on phones): code, name, phone, address. The code is
// fixed once saved, so editing shows it read-only. A server refusal lands on
// its field (warehouse.code_taken on the code).
export function WarehouseDialog({ open, onOpenChange, editing, onSave }: WarehouseDialogProps) {
  const { t } = useTranslation();
  const [errors, setErrors] = useState<FormErrors & { server?: Partial<Record<keyof WarehouseForm, string>> }>({});
  const k = "v2.warehouses.form.";
  const errText = (f: keyof WarehouseForm) =>
    errors.server?.[f] ?? (errors[f] === "required" ? t(`${k}required`) : errors[f] === "phone" ? t(`${k}phoneInvalid`) : undefined);

  return (
    <FormDialog
      key={open ? (editing?.id ?? "new") : "closed"}
      open={open}
      onOpenChange={(d) => {
        if (!d.open) setErrors({});
        onOpenChange(d);
      }}
      title={editing ? t(`${k}editTitle`) : t(`${k}addTitle`)}
      description={editing ? undefined : t(`${k}addDescription`)}
      saveLabel={t("common.save")}
      cancelLabel={t("common.cancel")}
      onSubmit={async ({ data, form: el }) => {
        const form = readForm((f) => String(data.get(f) ?? (f === "code" ? (editing?.code ?? "") : "")));
        const found = checkForm(form, !!editing);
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
          setErrors({ server: { [fe.field]: fe.message } });
          return;
        }
        notify.failed({ title: t("v2.saveFailed"), description: fe.message, code: errorCode(err), error: err });
      }}
      data-testid="warehouse-dialog"
    >
      <SimpleGrid columns={{ base: 1, md: 2 }} gap="4">
        <FormField
          label={t(`${k}code`)}
          required={!editing}
          error={errText("code")}
          hint={editing ? t(`${k}codeFixed`) : t(`${k}codeHint`)}
        >
          {editing ? (
            <Input value={editing.code} readOnly fontFamily="mono" bg="bg.muted" aria-readonly />
          ) : (
            <Input name="code" fontFamily="mono" autoComplete="off" textTransform="uppercase" placeholder="GD-02" />
          )}
        </FormField>
        <FormField label={t(`${k}name`)} required error={errText("name")}>
          <Input name="name" defaultValue={editing?.name} placeholder={t(`${k}namePlaceholder`)} />
        </FormField>
      </SimpleGrid>
      <FormField label={t(`${k}phone`)} optional error={errText("phone")}>
        <Input name="phone" type="tel" defaultValue={editing?.phone} placeholder="021 …" />
      </FormField>
      <FormField label={t(`${k}address`)} optional>
        <Textarea name="address" rows={2} autoresize defaultValue={editing?.address} placeholder={t(`${k}addressPlaceholder`)} />
      </FormField>
    </FormDialog>
  );
}
