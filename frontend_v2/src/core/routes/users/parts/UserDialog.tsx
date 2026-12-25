import { FactList, FormDialog, PasswordInput } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { Input } from "@chakra-ui/react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Role } from "@gen/auth_iface/v1/policy_pb";
import type { User } from "@gen/user_iface/v1/users_pb";

import { describeError, errorCode } from "../../../lib/errors";
import { serverFieldError } from "../../../lib/formErrors";
import { passwordProblem } from "../../../lib/password";
import { roleKey } from "../../../lib/roles";
import { useCreateUser, useUpdateRole } from "../queries";
import { nameOf, useRoleOptions } from "../words";
import { FormField } from "./FormField";
import { ChoiceSelect } from "../../../components/ChoiceSelect";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
type Field = "name" | "email" | "password" | "role";
type Errors = Partial<Record<Field, string>>;

export interface UserDialogProps {
  open: boolean;
  onOpenChange(details: { open: boolean }): void;
  // editing: the person whose role changes; without it the dialog adds one.
  editing?: User;
  onSaved(user: User, added: boolean): void;
}

// UserDialog adds a user (name, email, a first password, role) or changes a
// user's role. Justmart has no RPC to edit a name or email, so Edit shows
// them read-only and changes the role only (UpdateUserRole). New accounts
// get a password from the owner (min. 8 characters, as CreateUser checks);
// there is no email invitation.
export function UserDialog({ open, onOpenChange, editing, onSaved }: UserDialogProps) {
  const { t } = useTranslation();
  const [errors, setErrors] = useState<Errors>({});
  const create = useCreateUser();
  const updateRole = useUpdateRole();
  const roles = useRoleOptions(editing?.role);
  const start = editing?.role ?? Role.CASHIER;

  const submit = async (data: FormData, form: HTMLFormElement) => {
    const get = (f: Field) => String(data.get(f) ?? "").trim();
    const role = Number(get("role")) as Role;
    const found: Errors = {};
    if (!editing) {
      if (!get("email")) found.email = t("validation.required");
      else if (!EMAIL.test(get("email"))) found.email = t("validation.email");
      // The one password rule (card BF2): 8 characters, letters and numbers.
      const pwProblem = passwordProblem(String(data.get("password") ?? ""));
      if (pwProblem) found.password = t(pwProblem);
    }
    setErrors(found);
    const first = (["name", "email", "password"] as const).find((f) => found[f]);
    if (first) {
      (form.elements.namedItem(first) as HTMLElement | null)?.focus();
      return false;
    }
    try {
      if (editing) {
        const saved = editing.role === role ? editing : await updateRole.mutateAsync({ userId: editing.id, role });
        if (saved) onSaved(saved, false);
        return;
      }
      const saved = await create.mutateAsync({
        name: get("name"),
        email: get("email"),
        password: String(data.get("password") ?? ""),
        role,
      });
      if (saved) onSaved(saved, true);
    } catch (err) {
      const fe = serverFieldError(err);
      if (fe.field === "email" || fe.field === "password" || fe.field === "name") {
        setErrors({ [fe.field]: fe.message });
        (form.elements.namedItem(fe.field) as HTMLElement | null)?.focus();
        return false;
      }
      throw err;
    }
  };

  return (
    <FormDialog
      key={open ? (editing?.id ?? "new") : "closed"}
      open={open}
      onOpenChange={(d) => {
        if (!d.open) setErrors({});
        onOpenChange(d);
      }}
      title={editing ? t("v2.users.form.editTitle", { name: nameOf(editing) }) : t("v2.users.form.addTitle")}
      description={editing ? t("v2.users.form.editDescription") : t("v2.users.form.addDescription")}
      onSubmit={({ data, form }) => submit(data, form)}
      onError={(err) =>
        notify.failed({ title: t("v2.users.form.failed"), description: describeError(err), code: errorCode(err), error: err })
      }
    >
      {editing ? (
        <FactList
          align="start"
          items={[
            { id: "name", label: t("users.name"), value: nameOf(editing) },
            { id: "email", label: t("users.email"), value: editing.email },
          ]}
        />
      ) : (
        <>
          <FormField label={t("users.name")} error={errors.name}>
            <Input name="name" autoComplete="off" placeholder={t("v2.users.form.namePlaceholder")} />
          </FormField>
          <FormField label={t("users.email")} required error={errors.email} hint={t("v2.users.form.emailHint")}>
            <Input name="email" type="email" autoComplete="off" placeholder={t("v2.users.form.emailPlaceholder")} />
          </FormField>
          <FormField label={t("users.password")} required error={errors.password} hint={t("v2.users.form.passwordHint")}>
            <PasswordInput name="password" autoComplete="new-password" size="md" strength />
          </FormField>
        </>
      )}
      <FormField label={t("users.role")} hint={t("v2.users.form.roleHint")}>
        <ChoiceSelect
          name="role"
          defaultValue={String(start)}
          items={roles.map((r) => ({
            value: String(r.value),
            label: t("v2.users.form.roleOption", { role: r.label, text: t(`v2.users.roleText.${roleKey(r.value)}`) }),
          }))}
        />
      </FormField>
    </FormDialog>
  );
}
