import { Field, Input, NativeSelect, Switch } from "@chakra-ui/react";
import { FormDialog, notify } from "@wargasipil/san-ui-kit";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { Category } from "@gen/inventory_iface/v1/category_pb";

import { serverFieldError } from "../../../lib/formErrors";
import { usePack } from "../../../pack/active";
import { checkForm, fieldOf, fields, type FormErrors, formOf, NAME_MAX, NOTE_MAX, readForm, targetBp } from "../form";
import { useCreateCategory, useUpdateCategory } from "../queries";
import { friendly } from "../shared";
import { parentChoices, subsOf } from "../tree";
import { FormField } from "./cells";

export interface CategoryDialogProps {
  open: boolean;
  onOpenChange(details: { open: boolean }): void;
  // list is the whole set (for the parent choices and the name check).
  list: readonly Category[];
  // editing is the category being edited; without it the dialog adds one.
  editing?: Category;
  // parent starts a new category under this group (Add sub-category).
  parent?: string;
  onSaved?(c: Category, added: boolean): void;
}

// CategoryDialog adds or edits a category (kit guidelines section 6,
// "Creating things"): name, parent, description and the prescription-only
// label in a FormDialog, full screen on phones. Only two levels: a
// sub-category is never offered as a parent, and a group with sub-categories
// keeps no parent. Edit is a full replace (UpdateCategory takes every field).
export function CategoryDialog({ open, onOpenChange, list, editing, parent, onSaved }: CategoryDialogProps) {
  const { t } = useTranslation();
  const [errors, setErrors] = useState<FormErrors>({});
  const create = useCreateCategory();
  const update = useUpdateCategory();
  // rx: the "Perlu resep" switch, only where the pack sells on prescription.
  // Elsewhere an edit keeps whatever mark the category already had.
  const { prescriptions: rx, recipes } = usePack().features;
  const start = editing ? formOf(editing) : { name: "", parent: parent ?? "", note: "", rx: false, foodCostTarget: "" };
  const choices = parentChoices(list, editing);
  const locked = editing !== undefined && subsOf(list, editing.id).length > 0;
  const f = (k: string) => t(`v2.categories.form.${k}`);
  const title = editing ? f("editTitle") : parent ? f("addSubTitle") : f("addTitle");

  return (
    <FormDialog
      key={open ? `${editing?.id ?? "new"}-${parent ?? ""}` : "closed"}
      open={open}
      onOpenChange={(d) => {
        if (!d.open) setErrors({});
        onOpenChange(d);
      }}
      title={title}
      description={editing ? undefined : f("addDescription")}
      saveLabel={t("common.save")}
      cancelLabel={t("common.cancel")}
      failedTitle={t("v2.saveFailed")}
      onSubmit={async ({ data, form: el }) => {
        const form = readForm(data);
        const focus = (name: string) => (el.elements.namedItem(name) as HTMLElement | null)?.focus();
        const found = checkForm(form, list, t, editing);
        setErrors(found);
        const first = fields.find((x) => found[x]);
        if (first) {
          focus(first);
          return false;
        }
        const req = {
          name: form.name,
          parentId: form.parent,
          note: form.note,
          prescriptionOnly: rx ? form.rx : start.rx,
          // Sent only where the pack asks it; an edit without it keeps it.
          ...(recipes ? { foodCostTargetBp: targetBp(form.foodCostTarget) } : {}),
        };
        try {
          const saved = editing ? await update.mutateAsync({ id: editing.id, ...req }) : await create.mutateAsync(req);
          notify(t(editing ? "v2.categories.form.saved" : "v2.categories.form.added", { name: saved.name }), "success");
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
      <FormField label={f("name")} required error={errors.name}>
        <Input name="name" defaultValue={start.name} maxLength={NAME_MAX} placeholder={f("namePlaceholder")} />
      </FormField>
      <FormField
        label={f("parent")}
        hint={locked ? t("v2.categories.form.parentLocked", { name: editing?.name }) : f("parentHint")}
        error={errors.parent}
      >
        <NativeSelect.Root disabled={locked}>
          <NativeSelect.Field name="parent" defaultValue={start.parent}>
            <option value="">{f("noParent")}</option>
            {choices.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </NativeSelect.Field>
          <NativeSelect.Indicator />
        </NativeSelect.Root>
      </FormField>
      <FormField label={f("note")} optional error={errors.note}>
        <Input name="note" defaultValue={start.note} maxLength={NOTE_MAX} placeholder={f("notePlaceholder")} />
      </FormField>
      {recipes && (
        <FormField label={f("foodCostTarget")} optional hint={f("foodCostTargetHint")} error={errors.foodCostTarget}>
          <Input name="foodCostTarget" inputMode="decimal" defaultValue={start.foodCostTarget} placeholder="35" maxW="32" />
        </FormField>
      )}
      {rx && (
        <Field.Root>
          <Switch.Root name="rx" colorPalette="brand" defaultChecked={start.rx}>
            <Switch.HiddenInput />
            <Switch.Control>
              <Switch.Thumb />
            </Switch.Control>
            <Switch.Label>{f("rx")}</Switch.Label>
          </Switch.Root>
          <Field.HelperText>{f("rxHint")}</Field.HelperText>
        </Field.Root>
      )}
    </FormDialog>
  );
}
