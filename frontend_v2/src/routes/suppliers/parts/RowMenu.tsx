import { Button, chakra, IconButton, Menu, Portal } from "@chakra-ui/react";
import { icons } from "@wargasipil/san-ui-kit";
import { ArchiveIcon, ArchiveRestoreIcon, ChevronRightIcon, WalletIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { Supplier } from "@gen/inventory_iface/v1/supplier_pb";

import type { SupplierRow } from "../columns";

export interface RowActions {
  open(s: Supplier): void;
  edit(s: Supplier): void;
  pay(s: Supplier, poId?: string): void;
  archive(s: Supplier): void;
  restore(s: Supplier): void;
}

// RowMenu is the "..." at the end of a row and of a phone card: open, edit,
// and archive last, in red, under a divider (it asks first); an archived
// supplier offers Restore instead. A click on it does not open the row.
export function RowMenu({ s, actions, withPay = false }: { s: Supplier; actions: RowActions; withPay?: boolean }) {
  const { t } = useTranslation();
  return (
    <Menu.Root positioning={{ placement: "bottom-end" }}>
      <Menu.Trigger asChild>
        <IconButton
          variant="ghost"
          size="sm"
          color="brand.fg"
          aria-label={t("v2.suppliers.row.menu", { name: s.name })}
          onClick={(e) => e.stopPropagation()}
        >
          <icons.more />
        </IconButton>
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner>
          <Menu.Content minW="44" onClick={(e) => e.stopPropagation()}>
            {withPay && (
              <Menu.Item value="pay" onSelect={() => actions.pay(s)}>
                <WalletIcon />
                {t("purchasing.actions.pay")}
              </Menu.Item>
            )}
            <Menu.Item value="open" onSelect={() => actions.open(s)}>
              <ChevronRightIcon />
              {t("v2.suppliers.row.open")}
            </Menu.Item>
            <Menu.Item value="edit" onSelect={() => actions.edit(s)}>
              <icons.edit />
              {t("common.edit")}
            </Menu.Item>
            <Menu.Separator />
            {s.active ? (
              <Menu.Item value="archive" color="red.fg" onSelect={() => actions.archive(s)}>
                <ArchiveIcon />
                {t("common.archive")}
              </Menu.Item>
            ) : (
              <Menu.Item value="restore" onSelect={() => actions.restore(s)}>
                <ArchiveRestoreIcon />
                {t("common.unarchive")}
              </Menu.Item>
            )}
          </Menu.Content>
        </Menu.Positioner>
      </Portal>
    </Menu.Root>
  );
}

// RowEnd ends a row: the fast button Pay only while the shop owes the
// supplier money, then the "...".
export function RowEnd({ row, actions }: { row: SupplierRow; actions: RowActions }) {
  const { t } = useTranslation();
  return (
    <chakra.span display="flex" alignItems="center" justifyContent="flex-end" gap="1">
      {row.owed > 0n && row.s.active && (
        <Button
          size="xs"
          variant="outline"
          aria-label={t("v2.suppliers.row.payLabel", { name: row.s.name })}
          onClick={(e) => {
            e.stopPropagation();
            actions.pay(row.s);
          }}
        >
          <WalletIcon />
          {t("purchasing.actions.pay")}
        </Button>
      )}
      <RowMenu s={row.s} actions={actions} />
    </chakra.span>
  );
}
