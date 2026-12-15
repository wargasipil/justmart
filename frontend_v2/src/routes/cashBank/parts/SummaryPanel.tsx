import { chakra } from "@chakra-ui/react";
import { DetailPage, FactList, formatMonth, SummaryTiles } from "@wargasipil/san-ui-kit";
import { useTranslation } from "react-i18next";

import { K, money, unixDayText, useLang } from "../format";
import { typeOf } from "../ledger";
import type { AccountData } from "../queries";
import { timeText, todayYmd, unixOfDate } from "../time";

// SummaryPanel is the first tab (kit guidelines, "Detail pages", rule 5): the
// balance now, the money in (green) and out (red) this month (the month's
// entries added up), then the plain facts of the account.
export function SummaryPanel({ data }: { data: AccountData }) {
  const { t } = useTranslation();
  const lang = useLang();
  const a = data.account;
  const type = typeOf(a.type);
  const today = todayYmd();
  const month = formatMonth(today.year, today.month, lang);
  const none = "—";
  const use = a.usedForCash ? t(`${K}fact.useCash`) : a.usedForNonCash ? t(`${K}fact.useNonCash`) : t(`${K}fact.useNone`);
  const checked = a.reconciledAt ? unixDayText(a.reconciledAt, lang) : t(`${K}fact.never`);
  const facts = [
    { id: "type", label: t(`${K}fact.type`), value: t(`${K}type.${type}`) },
    ...(type === "cash" ? [] : [{ id: "provider", label: t(type === "bank" ? `${K}fact.bank` : `${K}fact.provider`), value: a.provider || none }]),
    ...(a.accountNumber
      ? [
          {
            id: "number",
            label: t(type === "bank" ? `${K}fact.number` : `${K}fact.walletNumber`),
            value: <chakra.span fontFamily="mono">{a.accountNumber}</chakra.span>,
          },
        ]
      : []),
    ...(a.holder ? [{ id: "holder", label: t(`${K}fact.holder`), value: a.holder }] : []),
    { id: "use", label: t(`${K}fact.use`), value: use },
    {
      id: "opening",
      label: t(`${K}fact.opening`),
      value: t(`${K}fact.openingValue`, { amount: money(data.openingBalance, lang), date: unixDayText(data.openingAt, lang) }),
    },
    { id: "checked", label: t(type === "cash" ? `${K}fact.counted` : `${K}fact.checked`), value: checked },
    ...(a.note ? [{ id: "note", label: t(`${K}fact.note`), value: a.note }] : []),
  ];

  return (
    <DetailPage.Panel value="summary">
      <SummaryTiles.Root mb="4">
        <SummaryTiles.Tile
          label={t(`${K}tile.balance`)}
          value={money(a.balance, lang)}
          context={t(`${K}tile.balanceAt`, { time: timeText(unixOfDate(new Date())) })}
        />
        <SummaryTiles.Tile label={t(`${K}tile.in`)} value={money(data.monthIn, lang)} context={month} tone="good" />
        <SummaryTiles.Tile label={t(`${K}tile.out`)} value={money(data.monthOut, lang)} context={month} tone="danger" />
      </SummaryTiles.Root>
      <FactList align="start" items={facts} />
    </DetailPage.Panel>
  );
}
