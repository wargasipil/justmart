import { Grid, SimpleGrid } from "@chakra-ui/react";
import { AppShell, BarChart, PageHeader, Stat } from "@wargasipil/san-ui-kit";
import { ShoppingCartIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { localDay } from "../../../lib/metrics";
import { useLang } from "../../suppliers/format";
import { count, K, money, shortMoney } from "../format";
import {
  averageOf,
  changeOf,
  greetingOf,
  marginOf,
  ownerTodos,
  type Period,
  recentActivity,
  timeText,
  weekPoints,
  windowsOf,
} from "../model/dashboard";
import {
  useActivity,
  useBestSellers,
  useCashierRanking,
  useDrawerCash,
  useOpenedAt,
  useOwnerFigures,
  useOwnerTodos,
  useWeekRevenue,
} from "../queries";
import { LineList } from "./LineList";
import { Panel } from "./Panel";
import { PeriodMenu } from "./PeriodMenu";
import { TodoList } from "./TodoList";

export interface OwnerViewProps {
  name: string;
  shop: string;
  warehouse: string;
  period: Period;
  onPeriod(p: Period): void;
  phone: boolean;
  pharmacy: boolean;
}

// OwnerView is the owner's and the admin's dashboard (design D8): the
// greeting with the period and the solid "Buka kasir"; four tiles with their
// change against the period before (revenue, profit, sales, cash on hand);
// the 7-day revenue chart next to "Perlu tindakan"; then best sellers, per
// cashier and recent activity. On a phone "Perlu tindakan" comes before the
// chart and "Buka kasir" is the top bar's cart icon.
export function OwnerView({ name, shop, warehouse, period, onPeriod, phone, pharmacy }: OwnerViewProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const openedAt = useOpenedAt();
  const today = localDay();
  const range = windowsOf(period, today).now;

  const figures = useOwnerFigures(period, openedAt).data;
  const week = useWeekRevenue(openedAt);
  const cash = useDrawerCash().data;
  const todos = useOwnerTodos(pharmacy);
  const best = useBestSellers(range, openedAt);
  const cashiers = useCashierRanking(range, openedAt);
  const activity = useActivity();

  const size = phone ? "sm" : "md";
  const show = (v: number) => (phone ? shortMoney(t, v, lang) : money(v, lang));
  const tile = (now: number, before: number) => {
    const c = changeOf(now, before);
    return { delta: `${c.percent}%`, trend: c.trend };
  };
  const weekday = new Date().toLocaleDateString(lang === "en" ? "en-US" : "id-ID", { weekday: "long" });
  const vs = t(`${K}vs.${period}`, { day: weekday });
  const when = t(`${K}when.${period}`);
  const date = new Date().toLocaleDateString(lang === "en" ? "en-US" : "id-ID", {
    weekday: "long",
    day: "numeric",
    month: "short",
    ...(phone ? {} : { year: "numeric" }),
  });
  const f = figures;

  return (
    <>
      <PageHeader.Root>
        <PageHeader.Title>{t(`${K}greet.${greetingOf(new Date().getHours())}`, { name })}</PageHeader.Title>
        <PageHeader.Description>
          {phone ? t(`${K}ownerLinePhone`, { date }) : t(`${K}ownerLine`, { shop, date, warehouse })}
        </PageHeader.Description>
        <PageHeader.Actions>
          <PeriodMenu value={period} onChange={onPeriod} />
          {/* Not an add: phones show it as the top bar's cart icon, not the round +. */}
          <AppShell.PageActions
            phone="top"
            main={{ value: "pos", label: t(`${K}openPos`), icon: <ShoppingCartIcon />, onSelect: () => navigate("/pos") }}
          />
        </PageHeader.Actions>
      </PageHeader.Root>

      <SimpleGrid columns={{ base: 2, lg: 4 }} gap="3" data-testid="owner-tiles">
        <Stat
          size={size}
          label={t(`${K}tile.revenue`)}
          value={f ? show(f.revenue) : undefined}
          loading={!f}
          {...(f ? tile(f.revenue, f.prevRevenue) : {})}
          help={phone ? undefined : vs}
        />
        <Stat
          size={size}
          label={t(`${K}tile.profit`)}
          value={f ? show(f.profit) : undefined}
          loading={!f}
          {...(f ? tile(f.profit, f.prevProfit) : {})}
          help={phone || !f ? undefined : t(`${K}tile.margin`, { n: marginOf(f.profit, f.revenue) })}
        />
        <Stat
          size={size}
          label={t(`${K}tile.count`)}
          value={f ? count(f.count, lang) : undefined}
          loading={!f}
          {...(f ? tile(f.count, f.prevCount) : {})}
          help={phone || !f ? undefined : t(`${K}tile.average`, { money: money(averageOf(f.revenue, f.count), lang) })}
        />
        <Stat
          size={size}
          label={t(`${K}tile.cash`)}
          value={cash ? show(cash.balance) : undefined}
          loading={!cash}
          help={phone || !cash ? undefined : t(`${K}tile.cashHelp`, { count: cash.accounts })}
        />
      </SimpleGrid>

      <Grid templateColumns={{ base: "1fr", lg: "3fr 2fr" }} gap="4" mt="4">
        <Panel
          title={t(`${K}chart.week`)}
          link={phone ? undefined : { label: t(`${K}chart.analytics`), to: "/analytics" }}
          order={{ base: 2, lg: 1 }}
        >
          <BarChart
            label={t(`${K}chart.week`)}
            data={week.data ? weekPoints(week.data.today, week.data.byDay, lang) : []}
            loading={week.isPending}
            highlight={6}
            format={(v) => shortMoney(t, v, lang)}
            legend={phone ? undefined : { bar: t(`${K}chart.thisWeek`), compare: t(`${K}chart.lastWeek`) }}
            height={phone ? 110 : 150}
            data-testid="week-chart"
          />
        </Panel>
        <Panel title={t(`${K}todo.title`)} order={{ base: 1, lg: 2 }}>
          <TodoList todos={todos.data ? ownerTodos(todos.data, pharmacy) : []} loading={todos.isPending} />
        </Panel>
      </Grid>

      <SimpleGrid columns={{ base: 1, md: 2, lg: 3 }} gap="4" mt="4">
        <Panel title={t(`${K}best.title`, { when })}>
          <LineList
            testId="best-sellers"
            empty={t(`${K}best.none`)}
            loading={best.isPending}
            lines={(best.data?.rows ?? []).map((b) => ({
              id: b.id,
              label: b.name,
              value: `${count(b.value, lang)}${b.unit ? ` ${b.unit}` : ""}`,
              to: `/products/${b.id}`,
            }))}
          />
        </Panel>
        <Panel title={t(`${K}cashiers.title`, { when })}>
          <LineList
            testId="per-cashier"
            empty={t(`${K}cashiers.none`)}
            loading={cashiers.isPending}
            lines={(cashiers.data?.rows ?? []).map((c) => {
              const v = { money: shortMoney(t, c.value, lang), n: count(c.count ?? 0, lang), name: c.name };
              return { id: c.id, label: c.name, value: t(`${K}cashiers.row`, v), spoken: t(`${K}cashiers.label`, v), to: "/analytics?view=users" };
            })}
          />
        </Panel>
        <Panel title={t(`${K}activity.title`)}>
          <LineList
            quiet
            testId="activity"
            empty={t(`${K}activity.none`)}
            loading={activity.isPending}
            lines={recentActivity(activity.data ?? []).map((a) => ({
              id: a.id,
              label: t(`${K}activity.${a.kind}`, { who: a.who, what: a.what }),
              value: timeText(a.at, today, lang),
              to: a.href,
            }))}
          />
        </Panel>
      </SimpleGrid>
    </>
  );
}
