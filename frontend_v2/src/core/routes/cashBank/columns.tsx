import { chakra } from "@chakra-ui/react";
import type { Column, Lang } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";

import type { MoneyAccount } from "./model";

import { K, money } from "./format";
import { typeOf } from "./ledger";
import { type AccountActions, AccountMenu } from "./parts/AccountMenu";
import { AccountName } from "./parts/AccountName";
import { RowActions } from "./parts/RowActions";

// AccountRow is one account with what the list shows of it, worked out once.
export interface AccountRow {
  a: MoneyAccount;
  // sub is the line under the name; last the "Terakhir" column.
  sub: string;
  last: string;
}

export type AccountColumn = "name" | "last" | "balance" | "actions";

interface ColumnsOptions {
  t: TFunction;
  lang: Lang;
  actions: AccountActions;
  phone: boolean;
  canWrite: boolean;
}

const balanceCell = (r: AccountRow, lang: Lang) => (
  <chakra.span fontWeight="semibold" color="ink" whiteSpace="nowrap" fontVariantNumeric="tabular-nums">
    {money(r.a.balance, lang)}
  </chakra.span>
);

// columnsOf gives the accounts list's columns: the icon and name with its
// number or use under it, the last activity, the balance (right, bold), then
// Move and the "...". On phones a card shows the name with both lines, the
// balance and the "..." (Move inside it). The list is grouped by type, so the
// columns sort within a group.
export function columnsOf({ t, lang, actions, phone, canWrite }: ColumnsOptions): Column<AccountRow, AccountColumn>[] {
  if (phone) {
    return [
      {
        key: "name",
        header: t(`${K}col.account`),
        value: (r) => r.a.name,
        cell: (r) => <AccountName type={typeOf(r.a.type)} name={r.a.name} lines={[r.sub, r.last]} />,
        card: "title",
      },
      { key: "balance", header: t(`${K}col.balance`), value: (r) => Number(r.a.balance), cell: (r) => balanceCell(r, lang), numeric: true, card: "badge" },
      {
        key: "actions",
        header: "",
        cell: (r) => <AccountMenu account={r.a} actions={actions} withMove canWrite={canWrite} />,
        sortable: false,
        card: "badge",
      },
    ];
  }
  return [
    {
      key: "name",
      header: t(`${K}col.account`),
      value: (r) => r.a.name,
      cell: (r) => <AccountName type={typeOf(r.a.type)} name={r.a.name} lines={[r.sub]} />,
    },
    {
      key: "last",
      header: t(`${K}col.last`),
      value: (r) => Number(r.a.lastActivityAt),
      cell: (r) => (
        <chakra.span textStyle="sm" color="ink.muted">
          {r.last}
        </chakra.span>
      ),
    },
    { key: "balance", header: t(`${K}col.balance`), value: (r) => Number(r.a.balance), cell: (r) => balanceCell(r, lang), numeric: true },
    {
      key: "actions",
      // The actions column has no heading (its buttons name themselves).
      header: "",
      cell: (r) => <RowActions account={r.a} actions={actions} canWrite={canWrite} />,
      sortable: false,
      width: canWrite ? "10rem" : "3.5rem",
    },
  ];
}
