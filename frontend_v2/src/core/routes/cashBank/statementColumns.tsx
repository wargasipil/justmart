import { chakra, Stack } from "@chakra-ui/react";
import { type Column, dateNames, type Lang, StatusBadge } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";
import { Link } from "react-router";

import { Role } from "@gen/auth_iface/v1/policy_pb";

import { roleKey } from "../../lib/roles";
import type { MoneyTxn } from "./model";

import { K, plain, signed, unixDayText } from "./format";
import { type TxnActions, TxnMenu } from "./parts/TxnMenu";
import type { DocLink } from "./statementFilter";
import { timeText, ymdOfUnix } from "./time";
import type { Wording } from "./words";

// StatementRow is one movement as the statement shows it: worded, with the
// account's balance right after it (the server's balance_after).
export interface StatementRow extends Wording {
  txn: MoneyTxn;
  text: string;
  // link is the row's document (statementFilter docLinkOf); null = none.
  link: DocLink | null;
}

export type StatementColumn = "time" | "description" | "who" | "amount" | "balance" | "actions";

// whoText: Oleh, "Dewi · Kasir"; "" when nobody was recorded (card HS1).
export function whoText(t: TFunction, txn: Pick<MoneyTxn, "actorName" | "actorRole">): string {
  if (!txn.actorName) return "";
  return txn.actorRole === Role.UNSPECIFIED ? txn.actorName : `${txn.actorName} · ${t(`dashboard.roles.${roleKey(txn.actorRole)}`)}`;
}

// whenText is "13 Des 14:05".
export function whenText(sec: bigint, lang: Lang): string {
  const d = ymdOfUnix(sec);
  return d ? `${d.day} ${dateNames[lang].months[d.month - 1]} ${timeText(sec)}` : "—";
}

const amountCell = (r: StatementRow, lang: Lang) => (
  <chakra.span
    color={r.txn.reversedById ? "ink.muted" : r.txn.amount >= 0n ? "green.fg" : "red.fg"}
    textDecoration={r.txn.reversedById ? "line-through" : undefined}
    fontWeight="semibold"
    whiteSpace="nowrap"
    fontVariantNumeric="tabular-nums"
  >
    {signed(r.txn.amount, lang)}
  </chakra.span>
);

// descriptionCell: the description (a link to the row's document: the sale,
// the restock order, the other account...) with a "Dibatalkan" badge on a
// cancelled row, the line under it, and the real date of a row moved out of a closed
// period ("Tanggal asli 30 Nov 2026").
const descriptionCell = (r: StatementRow, t: TFunction, lang: Lang) => (
  <Stack as="span" gap="0" minW="0">
    <chakra.span color="ink" display="inline-flex" alignItems="center" gap="2" flexWrap="wrap">
      {r.link ? (
        <chakra.span color="brand.fg" fontWeight="medium" textDecoration="underline" textUnderlineOffset="2px" _hover={{ color: "brand.emphasized" }}>
          <Link to={r.link.href} onClick={(e) => e.stopPropagation()} data-testid="txn-link">
            {r.main}
          </Link>
        </chakra.span>
      ) : (
        r.main
      )}
      {r.txn.reversedById && <StatusBadge status="skipped" size="sm" label={t(`${K}txn.cancelled`)} />}
    </chakra.span>
    {r.sub && (
      <chakra.span textStyle="xs" color="ink.muted">
        {r.sub}
      </chakra.span>
    )}
    {r.txn.originalOccurredAt > 0n && (
      <chakra.span textStyle="xs" color="ink.muted">
        {t(`${K}txn.originalDate`, { date: unixDayText(r.txn.originalOccurredAt, lang) })}
      </chakra.span>
    )}
  </Stack>
);

// statementColumnsOf: time, the description with the other side under it,
// the amount (green in, red out), the running balance and the "...". The
// server pages and orders the rows (newest first), so no column sorts. On
// phones a card shows the description with the time, and the amount.
export function statementColumnsOf(t: TFunction, lang: Lang, actions: TxnActions): Column<StatementRow, StatementColumn>[] {
  return [
    {
      key: "time",
      header: t(`${K}col.time`),
      cell: (r) => (
        <chakra.span textStyle="xs" whiteSpace="nowrap">
          <chakra.span fontFamily="mono">{whenText(r.txn.occurredAt, lang)}</chakra.span>
          {/* A phone card has no Oleh column: "time · Name · Role". */}
          {r.txn.actorName && (
            <chakra.span hideFrom="md" data-testid="txn-who-phone">
              {` · ${whoText(t, r.txn)}`}
            </chakra.span>
          )}
        </chakra.span>
      ),
      sortable: false,
      card: "meta",
      width: "8.5rem",
    },
    {
      key: "description",
      header: t(`${K}col.description`),
      cell: (r) => descriptionCell(r, t, lang),
      sortable: false,
      card: "title",
    },
    {
      key: "who",
      header: t(`${K}col.who`),
      cell: (r) => (
        <chakra.span textStyle="sm" color={r.txn.actorName ? "ink" : "ink.muted"} data-testid="txn-who">
          {whoText(t, r.txn) || "—"}
        </chakra.span>
      ),
      sortable: false,
      card: "hidden",
      width: "11rem",
    },
    { key: "amount", header: t(`${K}col.amount`), cell: (r) => amountCell(r, lang), numeric: true, sortable: false, card: "badge" },
    {
      key: "balance",
      header: t(`${K}col.balance`),
      cell: (r) => <chakra.span fontVariantNumeric="tabular-nums">{plain(r.txn.balanceAfter, lang)}</chakra.span>,
      numeric: true,
      sortable: false,
      card: "hidden",
    },
    {
      key: "actions",
      header: "",
      cell: (r) => <TxnMenu txn={r.txn} what={r.main} text={r.text} link={r.link} actions={actions} />,
      sortable: false,
      width: "3rem",
      card: "badge",
    },
  ];
}
