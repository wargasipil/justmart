import { chakra, Field } from "@chakra-ui/react";
import { ConnectError } from "@connectrpc/connect";
import { FormDialog, PasswordInput } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { CheckIcon, CircleIcon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { describeError, errorCode } from "../../../lib/errors";
import { checkPassword, type PasswordField, type PasswordRule, passwordRules } from "../model";
import { useChangeMyPassword } from "../queries";

const K = "v2.profile.";
const rules: readonly PasswordRule[] = ["length", "mix", "differs"];

// PasswordDialog changes the caller's own password (kit profile example): the
// current one, the new one with its checks ticked off while typing, and the
// repeat. A wrong current password lands under its field.
export function PasswordDialog({
  open,
  onOpenChange,
  userId,
}: {
  open: boolean;
  onOpenChange(details: { open: boolean }): void;
  userId: string;
}) {
  const { t } = useTranslation();
  const change = useChangeMyPassword();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [errors, setErrors] = useState<Partial<Record<PasswordField, string>>>({});
  const passed = passwordRules(current, next);
  const error = (f: PasswordField) => (errors[f] ? t(`${K}${errors[f]}`) : null);
  const reset = () => {
    setCurrent("");
    setNext("");
    setRepeat("");
    setErrors({});
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={(d) => {
        if (!d.open) reset();
        onOpenChange(d);
      }}
      size="sm"
      title={t(`${K}changePassword`)}
      description={t(`${K}pw.text`)}
      saveLabel={t(`${K}changePassword`)}
      cancelLabel={t("common.cancel")}
      onSubmit={async () => {
        const found = checkPassword(current, next, repeat);
        setErrors(found);
        if (Object.keys(found).length > 0) return false;
        await change.mutateAsync({ userId, oldPassword: current, newPassword: next });
        notify(t(`${K}pw.changed`), "success");
        reset();
      }}
      onError={(err) => {
        if (err instanceof ConnectError && err.rawMessage === "auth.current_password_wrong") {
          setErrors({ current: "pw.err.wrong" });
          return;
        }
        notify.failed({ title: t("v2.saveFailed"), description: describeError(err), code: errorCode(err), error: err });
      }}
    >
      <Field.Root invalid={errors.current !== undefined}>
        <Field.Label>{t(`${K}pw.current`)}</Field.Label>
        <PasswordInput autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.currentTarget.value)} data-testid="prof-current" />
        <Field.ErrorText>{error("current")}</Field.ErrorText>
      </Field.Root>
      <Field.Root invalid={errors.next !== undefined}>
        <Field.Label>{t(`${K}pw.new`)}</Field.Label>
        <PasswordInput autoComplete="new-password" value={next} onChange={(e) => setNext(e.currentTarget.value)} data-testid="prof-new" />
        <chakra.ul listStyle="none" m="0" p="0" mt="1" aria-label={t(`${K}pw.rules`)}>
          {rules.map((r) => (
            <chakra.li
              key={r}
              display="flex"
              alignItems="center"
              gap="1.5"
              textStyle="xs"
              color={passed[r] ? "green.fg" : "ink.muted"}
              data-passed={passed[r] ? "" : undefined}
            >
              {passed[r] ? <CheckIcon size={12} aria-hidden="true" /> : <CircleIcon size={12} aria-hidden="true" />}
              {t(`${K}pw.rule.${r}`)}
              <chakra.span srOnly>{passed[r] ? t(`${K}pw.ok`) : t(`${K}pw.missing`)}</chakra.span>
            </chakra.li>
          ))}
        </chakra.ul>
        <Field.ErrorText>{error("next")}</Field.ErrorText>
      </Field.Root>
      <Field.Root invalid={errors.repeat !== undefined}>
        <Field.Label>{t(`${K}pw.repeat`)}</Field.Label>
        <PasswordInput autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.currentTarget.value)} />
        <Field.ErrorText>{error("repeat")}</Field.ErrorText>
      </Field.Root>
    </FormDialog>
  );
}
