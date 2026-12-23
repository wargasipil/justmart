import { Checkbox, HStack, Input, Stack, Switch, Text } from "@chakra-ui/react";
import { FormDialog } from "@wargasipil/san-ui-kit";
import { notify } from "../../../../core/lib/notify";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { MenuOptionGroup } from "@gen/inventory_iface/v1/modifier_pb";

import { serverFieldError } from "../../../../core/lib/formErrors";
import { FieldBox } from "../../../../core/routes/productDetail/parts/FieldBox";
import { useCreateGroup, useUpdateGroup } from "../queries";

export interface GroupTarget {
  productId: string;
  // null = a new group.
  group: MenuOptionGroup | null;
}

// GroupDialog adds or changes an option group: its name ("Level pedas"),
// whether a pick is required (Wajib) and how many a guest may pick (1 = one
// of them; more = "maks N").
export function GroupDialog({ target, onClose }: { target: GroupTarget | null; onClose(): void }) {
  const key = target === null ? "closed" : (target.group?.id ?? "new");
  return <GroupForm key={key} target={target} onClose={onClose} />;
}

function GroupForm({ target, onClose }: { target: GroupTarget | null; onClose(): void }) {
  const { t } = useTranslation();
  const create = useCreateGroup();
  const update = useUpdateGroup();
  const g = target?.group ?? null;
  const [name, setName] = useState(g?.name ?? "");
  const [required, setRequired] = useState(g?.required ?? false);
  const [multi, setMulti] = useState((g?.maxSelect ?? 1) > 1);
  const [max, setMax] = useState(String(Math.max(g?.maxSelect ?? 3, 2)));
  const [errors, setErrors] = useState<{ name?: string; max?: string }>({});
  const k = (s: string, o: Record<string, unknown> = {}) => t(`pack.restaurant.options.group.${s}`, o);

  const submit = async () => {
    const n = multi ? Number(max) : 1;
    const found: typeof errors = {};
    if (!name.trim()) found.name = t("serverErrors.modifier.nameInvalid");
    if (!Number.isInteger(n) || n < 1 || n > 20) found.max = t("serverErrors.modifier.maxInvalid");
    setErrors(found);
    if (Object.keys(found).length > 0) return false;
    try {
      if (g) await update.mutateAsync({ id: g.id, name, required, maxSelect: n });
      else await create.mutateAsync({ productId: target!.productId, name, required, maxSelect: n });
    } catch (err) {
      const fe = serverFieldError(err);
      if (fe.field === "name" || fe.field === "max") {
        setErrors({ [fe.field]: fe.message });
        return false;
      }
      throw new Error(fe.message);
    }
    notify(g ? k("saved") : k("added", { name: name.trim() }), "success");
    onClose();
  };

  return (
    <FormDialog
      open={target !== null}
      onOpenChange={({ open }) => !open && onClose()}
      title={g ? k("editTitle") : k("addTitle")}
      description={k("description")}
      saveLabel={t("common.save")}
      cancelLabel={t("common.cancel")}
      failedTitle={t("v2.saveFailed")}
      onSubmit={submit}
    >
      <Stack gap="4">
        <FieldBox label={k("name")} error={errors.name} hint={k("nameHint")} required>
          <Input name="name" value={name} maxLength={40} onChange={(e) => setName(e.currentTarget.value)} aria-label={k("name")} data-testid="group-name" />
        </FieldBox>
        <HStack justify="space-between" align="start" gap="4">
          <Stack gap="0">
            <Text fontWeight="semibold" textStyle="sm">
              {k("required")}
            </Text>
            <Text textStyle="xs" color="ink.muted">
              {k("requiredHint")}
            </Text>
          </Stack>
          <Switch.Root checked={required} onCheckedChange={({ checked }) => setRequired(checked)} colorPalette="brand" aria-label={k("required")} data-testid="group-required">
            <Switch.HiddenInput />
            <Switch.Control>
              <Switch.Thumb />
            </Switch.Control>
          </Switch.Root>
        </HStack>
        <Checkbox.Root checked={multi} onCheckedChange={({ checked }) => setMulti(checked === true)} colorPalette="brand" data-testid="group-multi">
          <Checkbox.HiddenInput />
          <Checkbox.Control />
          <Checkbox.Label>{k("multi")}</Checkbox.Label>
        </Checkbox.Root>
        {multi && (
          <FieldBox label={k("max")} error={errors.max} hint={k("maxHint")} required>
            <Input name="max" type="number" inputMode="numeric" min={2} max={20} maxW="32" value={max} onChange={(e) => setMax(e.currentTarget.value)} aria-label={k("max")} data-testid="group-max" />
          </FieldBox>
        )}
      </Stack>
    </FormDialog>
  );
}
