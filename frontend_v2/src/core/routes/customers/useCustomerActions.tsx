import { confirm } from "@wargasipil/san-ui-kit";
import { notify } from "../../lib/notify";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import type { Customer } from "@gen/customer_iface/v1/customer_pb";

import type { RowActions } from "./columns";
import { type CustForm, CustomerDialog } from "./parts/CustomerDialog";
import { useArchiveCustomer, useCreateCustomer, useUpdateCustomer } from "./queries";

// useCustomerActions holds what the list and the detail page both do with a
// customer: open, add / edit (CustomerDialog) and archive (asks first).
// `dialogs` is rendered once by the page; `onArchived` runs after an archive.
export function useCustomerActions(onArchived?: () => void) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const create = useCreateCustomer();
  const update = useUpdateCustomer();
  const archive = useArchiveCustomer();
  const [dialog, setDialog] = useState<{ open: boolean; editing?: Customer }>({ open: false });

  // A refusal is the global toast (the archive mutation is not silent).
  const archiveIds = async (ids: readonly string[]) => {
    let done = 0;
    for (const id of ids) {
      try {
        await archive.mutateAsync(id);
        done++;
      } catch {
        return done;
      }
    }
    return done;
  };

  const actions: RowActions = {
    open: (c) => navigate(`/customers/${c.id}`),
    edit: (c) => setDialog({ open: true, editing: c }),
    archive: async (c) => {
      let done = 0;
      const ok = await confirm({
        title: t("v2.customers.archive.title", { name: c.name }),
        description: t("v2.customers.archive.text"),
        confirmLabel: t("common.archive"),
        cancelLabel: t("common.cancel"),
        destructive: true,
        onConfirm: async () => {
          done = await archiveIds([c.id]);
        },
      });
      if (ok && done > 0) {
        notify(t("v2.customers.archive.done", { name: c.name }), "success");
        onArchived?.();
      }
    },
  };

  const archiveMany = async (ids: string[]) => {
    let done = 0;
    const ok = await confirm({
      title: t("v2.customers.archive.manyTitle", { n: ids.length }),
      description: t("v2.customers.archive.text"),
      confirmLabel: t("common.archive"),
      cancelLabel: t("common.cancel"),
      destructive: true,
      onConfirm: async () => {
        done = await archiveIds(ids);
      },
    });
    if (ok && done > 0) notify(t("v2.customers.archive.doneMany", { n: done }), "success");
    return ok;
  };

  // save sends the dialog's form; a new customer's page opens after it.
  const save = async (form: CustForm) => {
    if (dialog.editing) {
      const saved = await update.mutateAsync({ id: dialog.editing.id, ...form });
      notify(t("v2.customers.form.saved", { name: saved.name }), "success");
      return;
    }
    const made = await create.mutateAsync(form);
    notify(t("v2.customers.form.added", { name: made.name }), "success");
    navigate(`/customers/${made.id}`);
  };

  const dialogs = (
    <CustomerDialog
      open={dialog.open}
      onOpenChange={({ open }) => setDialog((d) => ({ ...d, open }))}
      editing={dialog.editing}
      onSave={save}
    />
  );

  return { actions, archiveMany, dialogs, add: () => setDialog({ open: true }) };
}
