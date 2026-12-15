import { Button, chakra, Dialog, HStack, Portal, Stack, Text } from "@chakra-ui/react";
import { FormDialog, formatShortDate, notify, PasswordInput, todayOf, useT } from "@wargasipil/san-ui-kit";
import { CopyIcon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { User } from "@gen/user_iface/v1/users_pb";

import { describeError, errorCode } from "../../../lib/errors";
import { serverFieldError } from "../../../lib/formErrors";
import { useSetPassword } from "../queries";
import { dateOf, nameOf } from "../words";
import { FormField } from "./FormField";

// SetPasswordDialog: the owner gives someone a new password (ChangePassword
// with a user_id; no old password for another person), as the old frontend's
// "Ubah kata sandi" on the users list. Signed-in devices stay signed in.
export function SetPasswordDialog({ user, onClose }: { user?: User; onClose(): void }) {
  const { t } = useTranslation();
  const [error, setError] = useState<string>();
  const save = useSetPassword();
  return (
    <FormDialog
      key={user?.id ?? "closed"}
      open={!!user}
      onOpenChange={(d) => {
        if (!d.open) {
          setError(undefined);
          onClose();
        }
      }}
      size="sm"
      title={t("v2.users.pw.setTitle", { name: user ? nameOf(user) : "" })}
      description={t("v2.users.pw.setDescription")}
      onSubmit={async ({ data, form }) => {
        const next = String(data.get("next") ?? "");
        const focus = () => (form.elements.namedItem("next") as HTMLElement | null)?.focus();
        if (next.length < 8) {
          setError(t("validation.passwordMin"));
          focus();
          return false;
        }
        try {
          await save.mutateAsync({ userId: user!.id, newPassword: next });
          notify(t("v2.users.pw.setDone", { name: nameOf(user!) }), "success");
        } catch (err) {
          const fe = serverFieldError(err);
          if (fe.field) {
            setError(fe.message);
            focus();
            return false;
          }
          throw err;
        }
      }}
      onError={(err) =>
        notify.failed({ title: t("v2.users.form.failed"), description: describeError(err), code: errorCode(err), error: err })
      }
    >
      <FormField label={t("users.newPassword")} required error={error} hint={t("users.passwordHelp")}>
        <PasswordInput name="next" autoComplete="new-password" size="md" strength />
      </FormField>
    </FormDialog>
  );
}

export interface IssuedToken {
  user: User;
  token: string;
  expiresAt: bigint;
}

// TokenDialog shows a just-issued reset token once: the owner copies it and
// hands it to the person (chat, paper). It cannot be shown again.
export function TokenDialog({ issued, onClose }: { issued?: IssuedToken; onClose(): void }) {
  const { t } = useTranslation();
  const { lang } = useT();
  const expires = issued ? dateOf(issued.expiresAt) : undefined;
  const copy = async () => {
    if (!issued) return;
    try {
      await navigator.clipboard.writeText(issued.token);
      notify(t("v2.users.token.copied"), "success");
    } catch {
      notify(t("v2.users.token.copyFailed"), "warning");
    }
  };
  return (
    <Dialog.Root open={!!issued} onOpenChange={(d) => !d.open && onClose()} placement="center" size="sm">
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content>
            <Dialog.Header>
              <Dialog.Title>{t("v2.users.token.title", { name: issued ? nameOf(issued.user) : "" })}</Dialog.Title>
            </Dialog.Header>
            <Dialog.Body>
              <Stack gap="3">
                <Text color="ink.muted">{t("v2.users.token.text")}</Text>
                <chakra.code
                  display="block"
                  p="3"
                  rounded="md"
                  bg="bg.muted"
                  fontFamily="mono"
                  textStyle="sm"
                  wordBreak="break-all"
                  data-testid="reset-token"
                >
                  {issued?.token}
                </chakra.code>
                {expires && (
                  <Text textStyle="sm" color="ink.muted">
                    {t("v2.users.token.expires", {
                      date: formatShortDate(todayOf(expires), lang),
                      time: expires.toTimeString().slice(0, 5),
                    })}
                  </Text>
                )}
              </Stack>
            </Dialog.Body>
            <Dialog.Footer>
              <HStack gap="2">
                <Button variant="outline" onClick={() => void copy()}>
                  <CopyIcon />
                  {t("v2.users.token.copy")}
                </Button>
                <Button colorPalette="brand" onClick={onClose}>
                  {t("common.close")}
                </Button>
              </HStack>
            </Dialog.Footer>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}
