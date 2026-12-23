import { confirm } from "@wargasipil/san-ui-kit";
import { notify } from "../../lib/notify";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import type { Supplier } from "@gen/inventory_iface/v1/supplier_pb";

import { PayDialog } from "./parts/PayDialog";
import type { RowActions } from "./parts/RowMenu";
import { type SupForm, SupplierDialog } from "./parts/SupplierDialog";
import { useArchiveSupplier, useCreateSupplier, useUnarchiveSupplier, useUpdateSupplier } from "./queries";

// useSupplierActions holds what the list and the detail page both do with a
// supplier: open, add / edit (SupplierDialog), pay (PayDialog), archive (asks
// first) and restore. `dialogs` is rendered once by the page.
export function useSupplierActions() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const create = useCreateSupplier();
  const update = useUpdateSupplier();
  const archive = useArchiveSupplier();
  const unarchive = useUnarchiveSupplier();
  const [dialog, setDialog] = useState<{ open: boolean; editing?: Supplier }>({ open: false });
  // n gives the pay dialog a new key each time it opens, so it starts afresh.
  const [pay, setPay] = useState<{ open: boolean; s?: Supplier; poId?: string; n: number }>({ open: false, n: 0 });

  // archiveIds archives inside the confirm dialog. A refusal is the global
  // toast (the mutation is not silent); the dialog then just closes.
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
    open: (s) => navigate(`/inventory/suppliers/${s.id}`),
    edit: (s) => setDialog({ open: true, editing: s }),
    pay: (s, poId) => setPay((p) => ({ open: true, s, poId, n: p.n + 1 })),
    archive: async (s) => {
      let done = 0;
      const ok = await confirm({
        title: t("v2.suppliers.archive.title", { name: s.name }),
        description: t("inventory.suppliers.confirmArchive"),
        confirmLabel: t("common.archive"),
        cancelLabel: t("common.cancel"),
        destructive: true,
        onConfirm: async () => {
          done = await archiveIds([s.id]);
        },
      });
      if (ok && done > 0) notify(t("v2.suppliers.archive.done", { name: s.name }), "success");
    },
    restore: async (s) => {
      try {
        await unarchive.mutateAsync(s.id);
        notify(t("v2.suppliers.archive.restored", { name: s.name }), "success");
      } catch {
        // supplier.name_taken and the like: the global toast says it
      }
    },
  };

  const archiveMany = async (ids: string[]) => {
    let done = 0;
    const ok = await confirm({
      title: t("v2.suppliers.archive.manyTitle", { n: ids.length }),
      description: t("inventory.suppliers.confirmArchive"),
      confirmLabel: t("common.archive"),
      cancelLabel: t("common.cancel"),
      destructive: true,
      onConfirm: async () => {
        done = await archiveIds(ids);
      },
    });
    if (ok && done > 0) notify(t("v2.suppliers.archive.doneMany", { n: done }), "success");
    return ok;
  };

  // save sends the dialog's form; a new supplier's page opens after it.
  const save = async (form: SupForm) => {
    if (dialog.editing) {
      const saved = await update.mutateAsync({ id: dialog.editing.id, ...form });
      notify(t("v2.suppliers.form.saved", { name: saved.name }), "success");
      return;
    }
    const made = await create.mutateAsync(form);
    notify(t("v2.suppliers.form.added", { name: made.name, code: made.code }), "success");
    navigate(`/inventory/suppliers/${made.id}`);
  };

  const dialogs = (
    <>
      <SupplierDialog
        open={dialog.open}
        onOpenChange={({ open }) => setDialog((d) => ({ ...d, open }))}
        editing={dialog.editing}
        onSave={save}
      />
      {pay.s && (
        <PayDialog
          key={`pay-${pay.n}`}
          open={pay.open}
          onOpenChange={({ open }) => setPay((p) => ({ ...p, open }))}
          s={pay.s}
          poId={pay.poId}
        />
      )}
    </>
  );

  return { actions, archiveMany, dialogs, add: () => setDialog({ open: true }) };
}
