import { type DetailActions, icons } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";
import { ArchiveIcon, ArchiveRestoreIcon, BarcodeIcon } from "lucide-react";

import type { Product } from "@gen/inventory_iface/v1/product_pb";

export interface ActionHandlers {
  edit(): void;
  printLabel(): void;
  archive(): void;
  unarchive(): void;
}

// headerActions (kit guidelines "Detail pages" rule 1, old ProductDetail
// header): Edit is the solid main action, Print barcode an outline button
// (every role: a shelf label carries only sell-side data), Archive / Restore
// in the "..." menu, red, after a confirm. A role that cannot manage the
// catalog gets no Edit and no "..." menu (hidden, not disabled).
export function headerActions(t: TFunction, p: Product, canManage: boolean, on: ActionHandlers): DetailActions {
  return {
    main: canManage ? { value: "edit", label: t("common.edit"), icon: <icons.edit />, onSelect: on.edit } : undefined,
    others: [
      { value: "print", label: t("inventory.products.label.action"), icon: <BarcodeIcon />, onSelect: on.printLabel },
    ],
    more: !canManage
      ? []
      : p.active
        ? [{ value: "archive", label: t("common.archive"), icon: <ArchiveIcon />, destructive: true, onSelect: on.archive }]
        : [
            {
              value: "unarchive",
              label: t("inventory.products.unarchive"),
              icon: <ArchiveRestoreIcon />,
              onSelect: on.unarchive,
            },
          ],
  };
}
