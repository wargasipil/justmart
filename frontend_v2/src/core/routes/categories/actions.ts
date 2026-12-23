import { confirm } from "@wargasipil/san-ui-kit";
import { notify } from "../../lib/notify";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import type { Category } from "@gen/inventory_iface/v1/category_pb";

import { describeError, errorCode } from "../../lib/errors";
import { useSetActive } from "./queries";
import { friendly } from "./shared";
import { archiveCheck } from "./tree";

export interface RowActions {
  open(c: Category): void;
  // the rest are there for managers only.
  edit?(c: Category): void;
  addSub?(group: Category): void;
  archive?(c: Category): void;
  restore?(c: Category): void;
}

export interface ActionHandlers {
  onEdit(c: Category): void;
  onAddSub(group: Category): void;
  // afterArchive runs once a category left the active list.
  afterArchive?(c: Category): void;
}

// useCategoryActions gives the row menu's and the detail header's actions.
// Archive is refused, with the reason and the count, while the category still
// holds products or sub-categories (the counts are already on screen); an
// empty category asks to confirm. The server refuses the same
// (category.has_products / has_subcategories) if the list was stale; the
// confirm then reports that sentence.
export function useCategoryActions(list: readonly Category[], canManage: boolean, h: ActionHandlers): RowActions {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const setActive = useSetActive();
  const open = (c: Category) => navigate(`/inventory/categories/${c.id}`);
  if (!canManage) return { open };

  return {
    open,
    edit: h.onEdit,
    addSub: h.onAddSub,
    archive: async (c) => {
      const check = archiveCheck(list, c);
      if (!check.ok) {
        const title = t(`v2.categories.refuse.${check.reason}`, { count: check.n });
        notify(title, "warning", t(`v2.categories.refuse.${check.reason}Text`, { name: c.name }));
        return;
      }
      const ok = await confirm({
        title: t("v2.categories.archive.title", { name: c.name }),
        description: t("v2.categories.archive.text"),
        confirmLabel: t("common.archive"),
        cancelLabel: t("common.cancel"),
        destructive: true,
        onConfirm: async () => {
          try {
            await setActive.mutateAsync({ id: c.id, active: false });
          } catch (err) {
            throw friendly(err);
          }
        },
      });
      if (ok) {
        notify(t("v2.categories.archive.done", { name: c.name }), "success");
        h.afterArchive?.(c);
      }
    },
    restore: async (c) => {
      try {
        await setActive.mutateAsync({ id: c.id, active: true });
        notify(t("v2.categories.archive.restored", { name: c.name }), "success");
      } catch (err) {
        // e.g. category.name_taken or category.parent_archived
        notify.failed({
          title: t("v2.categories.archive.restoreFailed"),
          description: describeError(err),
          code: errorCode(err),
          error: err,
        });
      }
    },
  };
}
