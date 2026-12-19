import { Box, chakra, Text } from "@chakra-ui/react";
import { type Column, DataTable, EmptyState, formatMoney, type Lang } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";
import { BarChart3Icon } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { KitchenTicket } from "@gen/pos_iface/v1/kitchen_pb";
import type { RestoReportRow } from "@gen/pos_iface/v1/resto_report_pb";
import type { Shift } from "@gen/pos_iface/v1/shift_pb";

import { useLang } from "../../../core/routes/suppliers/format";
import { queueLabel } from "../kitchen/model";
import { average, channelLabel, costTone, hourLabel, num, pct, RK, type Tab, typeLabel } from "./model";

// The Analitik page's pieces (card R10): each figures tab's columns, the
// Shift and Batal tables, the empty state.

export const A = `${RK}ana.`;

type Col = Column<RestoReportRow, string>;

export const money = (v: bigint | number, lang: Lang) => formatMoney(Number(v), lang);

export function Empty({ loading }: { loading: boolean }) {
  const { t } = useTranslation();
  return (
    <EmptyState.Root size="md">
      <EmptyState.Indicator>
        <BarChart3Icon />
      </EmptyState.Indicator>
      <EmptyState.Title>{loading ? t(`${A}loading`) : t(`${A}empty`)}</EmptyState.Title>
      <EmptyState.Description>{t(`${A}emptyHint`)}</EmptyState.Description>
    </EmptyState.Root>
  );
}

const pad = (n: number) => String(n).padStart(2, "0");
export function dateTime(unix: bigint, lang: Lang) {
  const n = Number(unix);
  if (!n) return "—";
  const d = new Date(n * 1000);
  return `${d.toLocaleDateString(lang === "en" ? "en-US" : "id-ID", { day: "numeric", month: "short" })} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// where: a cancelled dish's order ("Meja 4", "A-029").
export const where = (tk: KitchenTicket, t: TFunction) => (tk.tableName ? t(`${A}table`, { name: tk.tableName }) : queueLabel(tk.queueNo) || "—");

// figureColumns: each figures tab's table (the mockup's per-menu columns;
// the others carry orders and the average bill instead of category / target).
export function figureColumns(tab: Tab, t: TFunction, lang: Lang): Col[] {
  const f = (r: RestoReportRow) => r.figures!;
  const moneyCol = (key: string, header: string, get: (r: RestoReportRow) => bigint, card?: Col["card"]): Col => ({
    key,
    header,
    numeric: true,
    sortable: true,
    descFirst: true,
    value: (r) => num(get(r)),
    cell: (r) => <chakra.span fontVariantNumeric="tabular-nums" whiteSpace="nowrap">{money(get(r), lang)}</chakra.span>,
    card,
  });
  const countCol = (key: string, header: string, get: (r: RestoReportRow) => bigint): Col => ({
    key,
    header,
    numeric: true,
    sortable: true,
    descFirst: true,
    value: (r) => num(get(r)),
    cell: (r) => count(num(get(r)), lang),
    card: "meta",
  });
  const fc: Col = {
    key: "fc",
    header: t(`${A}col.foodCost`),
    numeric: true,
    sortable: true,
    value: (r) => f(r).foodCostBp,
    cell: (r) => {
      const tone = costTone(f(r));
      return (
        <chakra.span fontWeight="semibold" color={tone === "over" ? "orange.fg" : tone === "ok" ? "green.fg" : undefined} data-tone={tone}>
          {f(r).foodSales > 0n ? pct(f(r).foodCostBp) : "—"}
        </chakra.span>
      );
    },
    card: "meta",
  };
  const target: Col = {
    key: "target",
    header: t(`${A}col.target`),
    numeric: true,
    sortable: false,
    value: (r) => f(r).targetBp,
    cell: (r) => <chakra.span color="ink.muted">{f(r).targetBp > 0 ? pct(f(r).targetBp) : "—"}</chakra.span>,
    card: "hidden",
  };
  const profit = moneyCol("profit", t(`${A}col.profit`), (r) => f(r).grossProfit, "meta");
  const sales = moneyCol("sales", t(`${A}col.sales`), (r) => f(r).sales, "badge");
  const hpp = moneyCol("hpp", t(`${A}col.hpp`), (r) => f(r).hpp, "hidden");
  const orders = countCol("orders", t(`${A}col.orders`), (r) => f(r).orders);
  const avg: Col = {
    key: "avg",
    header: t(`${A}col.average`),
    numeric: true,
    sortable: true,
    value: (r) => average(num(f(r).sales), num(f(r).orders)),
    cell: (r) => money(average(num(f(r).sales), num(f(r).orders)), lang),
    card: "hidden",
  };
  const name = (header: string, text: (r: RestoReportRow) => string): Col => ({
    key: "name",
    header,
    sortable: true,
    value: text,
    cell: (r) => <Text fontWeight="semibold">{text(r)}</Text>,
    card: "title",
  });
  switch (tab) {
    case "menu":
      return [
        name(t(`${A}col.menu`), (r) => r.name || "—"),
        { key: "group", header: t(`${A}col.category`), sortable: true, value: (r) => r.group, cell: (r) => <Text color="ink.muted">{r.group || "—"}</Text>, card: "meta" },
        countCol("portions", t(`${A}col.portions`), (r) => f(r).portions),
        sales,
        hpp,
        fc,
        target,
        profit,
      ];
    case "category":
      return [name(t(`${A}col.category`), (r) => r.name || t(`${A}noCategory`)), countCol("portions", t(`${A}col.portions`), (r) => f(r).portions), sales, hpp, fc, target, profit];
    case "hour":
      return [{ ...name(t(`${A}col.hour`), (r) => hourLabel(r.key)), sortable: false }, orders, sales, avg, fc, profit];
    case "type":
      return [name(t(`${A}col.type`), (r) => typeLabel(r.key, r.name, t)), orders, sales, avg, fc, profit];
    case "channel":
      return [
        name(t(`${A}col.channel`), (r) => channelLabel(r.key, r.name, t)),
        orders,
        sales,
        moneyCol("commission", t(`${A}col.commission`), (r) => f(r).commission, "meta"),
        fc,
        profit,
      ];
    default:
      return [name(t(`${A}col.waiter`), (r) => r.name || "—"), orders, sales, avg, profit];
  }
}

const count = (n: number, lang: Lang) => n.toLocaleString(lang === "en" ? "en-US" : "id-ID");

type ShiftCol = Column<Shift, string>;

// ShiftTable: the drawers closed in the period, with their difference
// (Selisih kas); the full report is the shift's page.
export function ShiftTable({ shifts, loading }: { shifts: readonly Shift[]; loading: boolean }) {
  const { t } = useTranslation();
  const lang = useLang();
  const columns: ShiftCol[] = [
    { key: "drawer", header: t(`${A}col.drawer`), sortable: true, value: (s) => s.drawerName, cell: (s) => <Text fontWeight="semibold">{s.drawerName}</Text>, card: "title" },
    { key: "who", header: t(`${A}col.opened`), sortable: true, value: (s) => s.openedByName, card: "meta" },
    { key: "closed", header: t(`${A}col.closed`), sortable: true, value: (s) => Number(s.closedAt), cell: (s) => dateTime(s.closedAt, lang), card: "meta" },
    { key: "orders", header: t(`${A}col.orders`), numeric: true, sortable: true, value: (s) => s.saleCount, card: "hidden" },
    { key: "cash", header: t(`${A}col.cashSales`), numeric: true, sortable: true, value: (s) => num(s.cashSales), cell: (s) => money(s.cashSales, lang), card: "badge" },
    {
      key: "diff",
      header: t(`${A}col.difference`),
      numeric: true,
      sortable: true,
      value: (s) => num(s.difference),
      cell: (s) => (
        <chakra.span fontWeight="semibold" color={s.difference < 0n ? "red.fg" : s.difference > 0n ? "orange.fg" : "ink.muted"}>
          {money(s.difference, lang)}
        </chakra.span>
      ),
      card: "meta",
    },
  ];
  return (
    <DataTable.Root<Shift, string> rows={shifts} columns={columns} rowKey={(s) => s.id} pageSize={500} label={t(`${A}tab.shift`)} data-testid="ana-table-shift">
      <DataTable.Table empty={<Empty loading={loading} />} />
    </DataTable.Root>
  );
}

export interface VoidLine {
  tk: KitchenTicket;
  l: KitchenTicket["lines"][number];
}

// VoidTable: every dish taken off after the kitchen had it in the period
// (the void log, which every role may read at /voids).
export function VoidTable({ lines, loading, totalAmount, count: n }: { lines: readonly VoidLine[]; loading: boolean; totalAmount: number; count: number }) {
  const { t } = useTranslation();
  const lang = useLang();
  const columns: Column<VoidLine, string>[] = [
    { key: "time", header: t(`${A}col.time`), sortable: true, value: (v) => Number(v.tk.createdAt), cell: (v) => dateTime(v.tk.createdAt, lang), card: "meta" },
    { key: "dish", header: t(`${A}col.dish`), sortable: true, value: (v) => v.l.productName, cell: (v) => <Text fontWeight="semibold">{`${v.l.qty}× ${v.l.productName}`}</Text>, card: "title" },
    { key: "where", header: t(`${A}col.where`), sortable: false, value: (v) => where(v.tk, t), card: "meta" },
    { key: "by", header: t(`${A}col.by`), sortable: true, value: (v) => v.tk.actorName, card: "meta" },
    { key: "reason", header: t(`${A}col.reason`), sortable: false, value: (v) => v.tk.reason || "—", card: "meta" },
    {
      key: "cooked",
      header: t(`${A}col.cooked`),
      sortable: false,
      value: (v) => (v.l.cooked ? 1 : 0),
      cell: (v) => <Text color={v.l.cooked ? "red.fg" : "orange.fg"}>{t(v.l.cooked ? `${A}cooked` : `${A}notCooked`)}</Text>,
      card: "badge",
    },
    { key: "value", header: t(`${A}col.value`), numeric: true, sortable: true, value: (v) => num(v.l.amount), cell: (v) => money(v.l.amount, lang), card: "hidden" },
  ];
  return (
    <Box>
      <DataTable.Root<VoidLine, string> rows={lines} columns={columns} rowKey={(v) => v.l.id} pageSize={500} label={t(`${A}tab.void`)} data-testid="ana-table-void">
        <DataTable.Table empty={<Empty loading={loading} />} />
      </DataTable.Root>
      {n > 0 && (
        <Text textStyle="sm" color="ink.muted" mt="2">
          {t(`${A}voidTotal`, { n, value: money(totalAmount, lang) })}
        </Text>
      )}
    </Box>
  );
}
