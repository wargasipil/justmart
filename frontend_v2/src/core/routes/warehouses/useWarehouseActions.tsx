import { confirm } from "@wargasipil/san-ui-kit";
import { notify } from "../../lib/notify";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import type { Warehouse } from "@gen/warehouse_iface/v1/warehouse_pb";

import { serverFieldError } from "../../lib/formErrors";
import { useTransferDialog } from "../transfers/useTransferDialog";
import { archiveBlock, type Stats, type WarehouseForm } from "./model";
import type { WarehouseActions } from "./parts/RowMenu";
import { WarehouseDialog } from "./parts/WarehouseDialog";
import { useArchiveWarehouse, useCreateWarehouse, useSetMainWarehouse, useUnarchiveWarehouse, useUpdateWarehouse } from "./queries";

// rethrow gives the confirm dialog's failure toast the translated sentence of a
// server token instead of the raw token.
async function translated(run: () => Promise<unknown>) {
  try {
    await run();
  } catch (err) {
    throw new Error(serverFieldError(err).message);
  }
}

// useWarehouseActions holds what the list and the detail page both do with a
// warehouse: open, add / edit (WarehouseDialog), Pindahkan stok (the transfer
// form), make it the main one and archive (both ask first). statsOf gives the
// figures the archive check reads (a warehouse holding stock is not archived).
// `dialogs` is rendered once by the page.
export function useWarehouseActions(statsOf: (id: string) => Stats | undefined = () => undefined) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const create = useCreateWarehouse();
  const update = useUpdateWarehouse();
  const archive = useArchiveWarehouse();
  const unarchive = useUnarchiveWarehouse();
  const setMain = useSetMainWarehouse();
  const transfer = useTransferDialog();
  const [dialog, setDialog] = useState<{ open: boolean; editing?: Warehouse }>({ open: false });
  const k = "v2.warehouses.";

  const actions: WarehouseActions = {
    open: (w) => navigate(`/warehouses/${w.id}`),
    move: (w) => transfer.open(w.id),
    edit: (w) => setDialog({ open: true, editing: w }),
    makeMain: async (w) => {
      const ok = await confirm({
        title: t(`${k}makeMain.title`, { name: w.name }),
        description: t(`${k}makeMain.text`),
        confirmLabel: t(`${k}makeMain.confirm`),
        cancelLabel: t("common.cancel"),
        onConfirm: () => translated(() => setMain.mutateAsync(w.id)),
      });
      if (ok) notify(t(`${k}makeMain.done`, { name: w.name }), "success");
    },
    archive: async (w) => {
      const block = archiveBlock(w, statsOf(w.id));
      if (block === "main") return notify(t(`${k}archive.main`), "warning", t(`${k}archive.mainHint`));
      if (block === "stock") return notify(t(`${k}archive.stock`, { name: w.name }), "warning", t(`${k}archive.stockHint`));
      if (block) return;
      const ok = await confirm({
        title: t(`${k}archive.title`, { name: w.name }),
        description: t(`${k}archive.text`),
        confirmLabel: t(`${k}archive.confirm`),
        cancelLabel: t("common.cancel"),
        destructive: true,
        onConfirm: () => translated(() => archive.mutateAsync(w.id)),
      });
      if (ok) notify(t(`${k}archive.done`, { name: w.name }), "success");
    },
    // Aktifkan lagi: an archived warehouse back in the lists (asks first).
    unarchive: async (w) => {
      const ok = await confirm({
        title: t(`${k}unarchive.title`, { name: w.name }),
        description: t(`${k}unarchive.text`),
        confirmLabel: t(`${k}unarchive.confirm`),
        cancelLabel: t("common.cancel"),
        onConfirm: () => translated(() => unarchive.mutateAsync(w.id)),
      });
      if (ok) notify(t(`${k}unarchive.done`, { name: w.name }), "success");
    },
  };

  // save sends the dialog's form; a new warehouse's page opens after it.
  const save = async (form: WarehouseForm) => {
    if (dialog.editing) {
      const saved = await update.mutateAsync({ id: dialog.editing.id, name: form.name, address: form.address, phone: form.phone });
      notify(t(`${k}form.saved`, { name: saved.name }), "success");
      return;
    }
    const made = await create.mutateAsync(form);
    notify(t(`${k}form.added`, { name: made.name }), "success");
    navigate(`/warehouses/${made.id}`);
  };

  const dialogs = (
    <>
      <WarehouseDialog
        open={dialog.open}
        onOpenChange={({ open }) => setDialog((d) => ({ ...d, open }))}
        editing={dialog.editing}
        onSave={save}
      />
      {transfer.dialog}
    </>
  );

  return { actions, dialogs, add: () => setDialog({ open: true }), moveFrom: transfer.open };
}
