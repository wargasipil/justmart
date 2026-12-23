import { confirm } from "@wargasipil/san-ui-kit";
import { notify } from "../../lib/notify";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import type { Manufacturer } from "@gen/inventory_iface/v1/manufacturer_pb";

import { describeError, errorCode } from "../../lib/errors";
import { useSetActive } from "./queries";
import { friendly } from "./shared";

export interface RowActions {
  open(m: Manufacturer): void;
  // edit / archive / restore are there for managers only.
  edit?(m: Manufacturer): void;
  archive?(m: Manufacturer): void;
  restore?(m: Manufacturer): void;
}

// useRowActions gives the row menu's and the detail header's actions.
// Archive asks first (kit confirm: Archive is red, the dialog reports its own
// failure); restore goes straight through, as in the kit example.
export function useRowActions(canManage: boolean, onEdit: (m: Manufacturer) => void): RowActions {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const setActive = useSetActive();

  const open = (m: Manufacturer) => navigate(`/inventory/manufacturers/${m.id}`);
  if (!canManage) return { open };

  return {
    open,
    edit: onEdit,
    archive: async (m) => {
      const ok = await confirm({
        title: t("v2.manufacturers.archive.title", { name: m.name }),
        description: t("v2.manufacturers.archive.text"),
        confirmLabel: t("common.archive"),
        cancelLabel: t("common.cancel"),
        destructive: true,
        onConfirm: async () => {
          try {
            await setActive.mutateAsync({ id: m.id, active: false });
          } catch (err) {
            throw friendly(err);
          }
        },
      });
      if (ok) notify(t("v2.manufacturers.archive.done", { name: m.name }), "success");
    },
    restore: async (m) => {
      try {
        await setActive.mutateAsync({ id: m.id, active: true });
        notify(t("v2.manufacturers.archive.restored", { name: m.name }), "success");
      } catch (err) {
        // manufacturer.name_taken: an active one already has this name.
        notify.failed({
          title: t("v2.manufacturers.archive.restoreFailed"),
          description: describeError(err),
          code: errorCode(err),
          error: err,
        });
      }
    },
  };
}

// useArchiveMany archives the selected manufacturers one by one (there is no
// bulk RPC) after one confirm; true when it went through.
export function useArchiveMany() {
  const { t } = useTranslation();
  const setActive = useSetActive();
  return async (ids: string[]): Promise<boolean> => {
    const ok = await confirm({
      title: t("v2.manufacturers.archive.manyTitle", { count: ids.length }),
      description: t("v2.manufacturers.archive.manyText"),
      confirmLabel: t("common.archive"),
      cancelLabel: t("common.cancel"),
      destructive: true,
      onConfirm: async () => {
        try {
          for (const id of ids) await setActive.mutateAsync({ id, active: false });
        } catch (err) {
          throw friendly(err);
        }
      },
    });
    if (ok) notify(t("v2.manufacturers.archive.doneMany", { count: ids.length }), "success");
    return ok;
  };
}
