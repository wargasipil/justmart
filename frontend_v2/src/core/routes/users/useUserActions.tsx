import { confirm } from "@wargasipil/san-ui-kit";
import { notify } from "../../lib/notify";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import type { User } from "@gen/user_iface/v1/users_pb";

import { useAuth } from "../../lib/auth";
import { describeError, errorCode } from "../../lib/errors";
import { roleName, nameOf } from "./words";
import { useIssueResetToken, useSetActive } from "./queries";
import { type IssuedToken, SetPasswordDialog, TokenDialog } from "./parts/PasswordDialogs";
import { UserDialog } from "./parts/UserDialog";

export interface UserActions {
  add(): void;
  open(u: User): void;
  edit(u: User): void;
  setPassword(u: User): void;
  issueToken(u: User): void;
  deactivate(u: User): void;
  activate(u: User): void;
  // isSelf: the signed-in owner's own account (their password lives on the
  // profile page, as in the old frontend).
  isSelf(u: User): boolean;
}

// useUserActions holds the users screen's dialogs and actions, shared by the
// list's row menu and the detail page's header. The owner may change their own
// role and switch their own account off (with a warning in the confirm) as
// long as another active Pemilik remains; the server refuses the last one
// (user.last_owner, v2.0.3) and the failure toast says why.
export function useUserActions(): { actions: UserActions; dialogs: ReactNode } {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user: me, refreshUser } = useAuth();
  const setActive = useSetActive();
  const issue = useIssueResetToken();
  const [dialog, setDialog] = useState<{ open: boolean; editing?: User }>({ open: false });
  const [pwFor, setPwFor] = useState<User>();
  const [issued, setIssued] = useState<IssuedToken>();

  const isSelf = (u: User) => !!me && me.id === u.id;

  const actions: UserActions = {
    isSelf,
    add: () => setDialog({ open: true }),
    open: (u) => navigate(`/users/${u.id}`),
    edit: (u) => setDialog({ open: true, editing: u }),
    setPassword: (u) => setPwFor(u),
    issueToken: async (u) => {
      let got: IssuedToken | undefined;
      const ok = await confirm({
        title: t("v2.users.token.confirmTitle", { name: nameOf(u) }),
        description: t("v2.users.token.confirmText"),
        confirmLabel: t("v2.users.token.confirm"),
        onConfirm: async () => {
          const res = await issue.mutateAsync(u.id);
          got = { user: u, token: res.token, expiresAt: res.expiresAt };
        },
      });
      if (ok && got) setIssued(got);
    },
    deactivate: async (u) => {
      const ok = await confirm({
        title: t("v2.users.deactivate.title", { name: nameOf(u) }),
        description: isSelf(u) ? t("v2.users.deactivate.selfText") : t("v2.users.deactivate.text"),
        confirmLabel: t("v2.users.deactivate.confirm"),
        destructive: true,
        onConfirm: async () => {
          await setActive.mutateAsync({ userId: u.id, active: false });
        },
      });
      if (ok) notify(t("v2.users.deactivated", { name: nameOf(u) }), "success");
    },
    // Activating loses nothing, so it does not ask.
    activate: async (u) => {
      try {
        await setActive.mutateAsync({ userId: u.id, active: true });
      } catch (err) {
        notify.failed({ title: t("v2.users.form.failed"), description: describeError(err), code: errorCode(err), error: err });
        return;
      }
      notify(t("v2.users.activated", { name: nameOf(u) }), "success", t("v2.users.activatedHint"));
    },
  };

  const onSaved = (saved: User, added: boolean) => {
    setDialog({ open: false });
    if (added) {
      notify(t("v2.users.added", { name: nameOf(saved) }), "success", t("v2.users.addedHint", { email: saved.email }));
      navigate(`/users/${saved.id}`);
    } else {
      if (isSelf(saved)) void refreshUser();
      notify(t("v2.users.roleSaved", { name: nameOf(saved), role: roleName(t, saved.role) }), "success");
    }
  };

  const dialogs = (
    <>
      <UserDialog
        open={dialog.open}
        editing={dialog.editing}
        onOpenChange={({ open }) => setDialog((d) => ({ ...d, open }))}
        onSaved={onSaved}
      />
      <SetPasswordDialog user={pwFor} onClose={() => setPwFor(undefined)} />
      <TokenDialog issued={issued} onClose={() => setIssued(undefined)} />
    </>
  );
  return { actions, dialogs };
}
