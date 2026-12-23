import { confirm } from "@wargasipil/san-ui-kit";
import { notify } from "../../lib/notify";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import type { MoneyAccount } from "./model";

import { K } from "./format";
import { AccountDialog } from "./parts/AccountDialog";
import type { AccountActions } from "./parts/AccountMenu";
import { RecordDialog } from "./parts/RecordDialog";
import { SalesAccountsDialog } from "./parts/SalesAccountsDialog";
import { TransferDialog } from "./parts/TransferDialog";
import { useArchiveAccount, useMoneyAccounts, useUnarchiveAccount } from "./queries";

export const LIST = "/cash-bank";
export const CATEGORIES = `${LIST}/categories`;
export const RECAP = `${LIST}/recap`;
export const accountPath = (id: string) => `${LIST}/${id}`;

// n gives a dialog a new key each time it opens, so it starts afresh.
interface DialogState {
  open: boolean;
  n: number;
  account?: string;
  editing?: MoneyAccount;
}
const closed: DialogState = { open: false, n: 0 };
const opening = (account?: string, editing?: MoneyAccount) => (d: DialogState) => ({ open: true, n: d.n + 1, account, editing });

// useAccountActions holds what the list and the detail page both do with an
// account: open, add / edit (AccountDialog), move money (TransferDialog),
// record a transaction (RecordDialog), the accounts for sales, archive (asks
// first) and restore. `dialogs` is rendered once by the page.
export function useAccountActions() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const archive = useArchiveAccount();
  const unarchive = useUnarchiveAccount();
  const [transfer, setTransfer] = useState<DialogState>(closed);
  const [record, setRecord] = useState<DialogState>(closed);
  const [form, setForm] = useState<DialogState>(closed);
  const [sales, setSales] = useState<DialogState>(closed);
  // The dialogs choose among the active accounts.
  const activeQ = useMoneyAccounts(false, transfer.open || record.open || sales.open);
  const active = activeQ.data ?? [];

  const actions: AccountActions = {
    open: (a) => navigate(accountPath(a.id)),
    move: (a) => setTransfer(opening(a.id)),
    edit: (a) => setForm(opening(undefined, a)),
    archive: async (a) => {
      let done = false;
      const ok = await confirm({
        title: t(`${K}archive.title`, { name: a.name }),
        description: t(`${K}archive.text`),
        confirmLabel: t(`${K}archive.confirm`),
        cancelLabel: t("common.cancel"),
        destructive: true,
        // A refusal (finance.balance_not_zero, finance.account_in_use) is the
        // global toast; the dialog then just closes.
        onConfirm: async () => {
          try {
            await archive.mutateAsync(a.id);
            done = true;
          } catch {
            // reported by the query cache
          }
        },
      });
      if (ok && done) notify(t(`${K}archive.done`, { name: a.name }), "success");
    },
    restore: async (a) => {
      try {
        await unarchive.mutateAsync(a.id);
        notify(t(`${K}archive.restored`, { name: a.name }), "success");
      } catch {
        // finance.name_taken and the like: the global toast says it
      }
    },
  };

  const saved = (a: MoneyAccount, created: boolean) => {
    if (!created) {
      notify(t(`${K}toast.saved`, { name: a.name }), "success");
      return;
    }
    notify(t(`${K}toast.added`, { name: a.name }), "success");
    navigate(accountPath(a.id));
  };

  const dialogs = (
    <>
      <TransferDialog
        key={`move-${transfer.n}`}
        open={transfer.open}
        onOpenChange={({ open }) => setTransfer((d) => ({ ...d, open }))}
        accounts={active}
        from={transfer.account}
      />
      <RecordDialog
        key={`record-${record.n}`}
        open={record.open}
        onOpenChange={({ open }) => setRecord((d) => ({ ...d, open }))}
        accounts={active}
        account={record.account}
      />
      <AccountDialog
        key={`account-${form.n}`}
        open={form.open}
        onOpenChange={({ open }) => setForm((d) => ({ ...d, open }))}
        editing={form.editing}
        onSaved={saved}
      />
      <SalesAccountsDialog
        key={`sales-${sales.n}`}
        open={sales.open}
        onOpenChange={({ open }) => setSales((d) => ({ ...d, open }))}
        accounts={active}
      />
    </>
  );

  return {
    actions,
    dialogs,
    add: () => setForm(opening()),
    moveFrom: (id?: string) => setTransfer(opening(id)),
    recordOn: (id?: string) => setRecord(opening(id)),
    salesAccounts: () => setSales(opening()),
  };
}
