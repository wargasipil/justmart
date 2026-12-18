import { Button, Grid, SimpleGrid } from "@chakra-ui/react";
import { BarChart, PageHeader, Stat } from "@wargasipil/san-ui-kit";
import { ShoppingCartIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { localDay } from "../../../lib/metrics";
import { useLang } from "../../suppliers/format";
import { count, K, money, shortMoney } from "../format";
import { averageOf, CASHIER_PERIODS, grainOf, hourPoints, type Period, seriesPoints, shiftTodos, timeText } from "../model/dashboard";
import { useMyFigures, useMyLastSale, useShiftTodos } from "../myQueries";
import { OpenPosBar } from "./OpenPosBar";
import { Panel } from "./Panel";
import { PeriodMenu } from "./PeriodMenu";
import { TodoList } from "./TodoList";

export interface CashierViewProps {
  userId: string;
  name: string;
  role: string;
  warehouse: string;
  period: Period;
  onPeriod(p: Period): void;
  phone: boolean;
  pharmacy: boolean;
}

// CashierView is a cashier's (and an apoteker's) dashboard: their own sales
// only. The period makes it their performance over 7 days or the month too,
// so there is no separate "Kinerja saya" page (design D8). Tiles: my sales,
// items sold, my last sale; my sales per hour today (the same day last week
// dashed) or per day; "Untuk shift ini"; a big "Buka kasir" (a bar above the
// bottom bar on a phone, where "Untuk shift ini" comes before the chart).
export function CashierView({ userId, name, role, warehouse, period, onPeriod, phone, pharmacy }: CashierViewProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const today = localDay();
  const mine = useMyFigures(period);
  const last = useMyLastSale(userId).data;
  const todos = useShiftTodos(userId, pharmacy);
  const m = mine.data;
  const size = phone ? "sm" : "md";
  const grain = grainOf(period);
  const hourly = grain === "hour";
  const chartTitle = t(`${K}my.${grain === "hour" ? "hourly" : grain === "day" ? "daily" : grain === "week" ? "weekly" : "monthly"}`);
  const weekday = new Date().toLocaleDateString(lang === "en" ? "en-US" : "id-ID", { weekday: "long" });

  const data = !m
    ? []
    : hourly
      ? hourPoints(m.buckets, m.lastWeek, new Date().getHours())
      : seriesPoints(m.series, grain, lang, t(`${K}my.weekShort`));

  return (
    <>
      <PageHeader.Root>
        <PageHeader.Title>{t(`${K}hello`, { name })}</PageHeader.Title>
        <PageHeader.Description>{t(`${K}cashierLine`, { role, warehouse })}</PageHeader.Description>
        <PageHeader.Actions>
          <PeriodMenu value={period} onChange={onPeriod} periods={CASHIER_PERIODS} />
          {!phone && (
            <Button asChild colorPalette="brand" size="lg" data-testid="open-pos">
              <Link to="/pos">
                <ShoppingCartIcon />
                {t(`${K}openPos`)}
              </Link>
            </Button>
          )}
        </PageHeader.Actions>
      </PageHeader.Root>

      <SimpleGrid columns={{ base: 2, md: 3 }} gap="3" data-testid="cashier-tiles">
        <Stat
          size={size}
          label={t(`${K}my.sales`, { when: t(`${K}when.${period}`) })}
          value={m ? (phone ? shortMoney(t, m.revenue, lang) : money(m.revenue, lang)) : undefined}
          loading={!m}
          help={m ? t(`${K}my.salesHelp`, { count: m.count }) : undefined}
        />
        <Stat
          size={size}
          label={t(`${K}my.items`)}
          value={m ? count(m.items, lang) : undefined}
          loading={!m}
          help={m ? t(`${K}my.itemsHelp`, { money: money(averageOf(m.revenue, m.count), lang) }) : undefined}
        />
        <Stat
          size={size}
          label={t(`${K}my.last`)}
          value={last === undefined ? undefined : last ? timeText(last.at, today, lang) : t(`${K}my.lastNone`)}
          loading={last === undefined}
          help={last?.no}
          gridColumn={{ base: "span 2", md: "auto" }}
        />
      </SimpleGrid>

      <Grid templateColumns={{ base: "1fr", lg: "3fr 2fr" }} gap="4" mt="4">
        <Panel title={chartTitle} order={{ base: 2, lg: 1 }}>
          <BarChart
            label={chartTitle}

            data={data}
            loading={mine.isPending}
            highlight={data.length - 1}
            format={(v) => shortMoney(t, v, lang)}
            legend={hourly && !phone ? { bar: t(`${K}chart.today`), compare: t(`${K}chart.sameDay`, { day: weekday }) } : undefined}
            height={phone ? 110 : 150}
            data-testid="shift-chart"
          />
        </Panel>
        <Panel title={t(`${K}shift.title`)} order={{ base: 1, lg: 2 }}>
          <TodoList todos={todos.data ? shiftTodos(todos.data, pharmacy) : []} loading={todos.isPending} />
        </Panel>
      </Grid>

      {phone && <OpenPosBar />}
    </>
  );
}
