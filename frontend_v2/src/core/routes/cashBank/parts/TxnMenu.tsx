import { IconButton, Menu, Portal } from "@chakra-ui/react";
import { icons } from "@wargasipil/san-ui-kit";
import { ChevronRightIcon, CopyIcon, Undo2Icon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { type MoneyTxn, reversible } from "../model";
import type { DocLink } from "../statementFilter";

import { K } from "../format";

export interface TxnActions {
  // open goes to the row's document (a sale, a restock order, the other
  // account of a transfer, Aset tetap, Pajak).
  open(href: string): void;
  copy(text: string): void;
  // cancel is Batalkan transaksi (the owner only; undefined hides it).
  cancel?(txn: MoneyTxn): void;
}

export interface TxnMenuProps {
  txn: MoneyTxn;
  // what names the movement for screen readers ("Bayar PO-2026-0003").
  what: string;
  // text is the whole description, what Copy copies.
  text: string;
  // link is the row's document (null = none).
  link: DocLink | null;
  actions: TxnActions;
}

// TxnMenu is the "..." at the end of a statement row: open the row's document
// (the sale, the restock order, the other account of a transfer, the fixed
// asset or the tax), copy the description, and Batalkan transaksi (red, under a
// divider; it asks for a reason first) for a row booked by hand (income,
// expense, the owner's money, a transfer and its fee) that is not cancelled
// yet and is not itself a cancellation. Keuangan never deletes a row: the
// cancellation is a new opposite row, and both stay. The kit example's
// "Show receipt" is gone: the server keeps no receipts.
export function TxnMenu({ txn, what, text, link, actions }: TxnMenuProps) {
  const { t } = useTranslation();
  const canCancel = !!actions.cancel && reversible(txn);
  return (
    <Menu.Root positioning={{ placement: "bottom-end" }}>
      <Menu.Trigger asChild>
        <IconButton variant="ghost" size="sm" color="brand.fg" aria-label={t(`${K}txn.menu`, { what })} onClick={(e) => e.stopPropagation()}>
          <icons.more />
        </IconButton>
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner>
          <Menu.Content minW="44">
            {link && (
              <Menu.Item value="open" onSelect={() => actions.open(link.href)} data-testid="txn-open">
                <ChevronRightIcon />
                {t(`${K}txn.open.${link.kind}`, { name: link.label || "—" })}
              </Menu.Item>
            )}
            <Menu.Item value="copy" onSelect={() => actions.copy(text)}>
              <CopyIcon />
              {t(`${K}txn.copy`)}
            </Menu.Item>
            {canCancel && (
              <>
                <Menu.Separator />
                <Menu.Item value="cancel" color="red.fg" onSelect={() => actions.cancel?.(txn)}>
                  <Undo2Icon />
                  {t(`${K}txn.cancel`)}
                </Menu.Item>
              </>
            )}
          </Menu.Content>
        </Menu.Positioner>
      </Portal>
    </Menu.Root>
  );
}
