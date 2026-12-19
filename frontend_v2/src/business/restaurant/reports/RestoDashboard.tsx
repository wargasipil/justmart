import { Box, chakra, Flex, Grid, SimpleGrid, Text } from "@chakra-ui/react";
import { AppShell, BarChart, PageHeader, Stat } from "@wargasipil/san-ui-kit";
import { ChevronRightIcon, CircleAlertIcon, ClockIcon, CookingPotIcon, LockOpenIcon, TriangleAlertIcon } from "lucide-react";
import type { TFunction } from "i18next";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router";

import { localDay } from "../../../core/lib/metrics";
import { count, money, shortMoney } from "../../../core/routes/dashboard/format";
import { changeOf, readPeriod, type Period } from "../../../core/routes/dashboard/model/dashboard";
import { Panel } from "../../../core/routes/dashboard/parts/Panel";
import { PeriodMenu } from "../../../core/routes/dashboard/parts/PeriodMenu";
import { useLang } from "../../../core/routes/suppliers/format";
import { type ActionLine, actionLines, average, busiest, costTone, dashboardWindows, hourSpan, num, pct, RK, turnover, typeLabel } from "./model";
import { useRestoDashboard } from "./queries";

const RouterLink = chakra(Link);

const D = `${RK}dash.`;

// The icon and colour of each "Perlu tindakan" line (the mockup's).
const ICONS: Record<string, { icon: ReactNode; color: string }> = {
  negative: { icon: <CircleAlertIcon size={16} />, color: "red.fg" },
  low: { icon: <TriangleAlertIcon size={16} />, color: "orange.fg" },
  table: { icon: <ClockIcon size={16} />, color: "orange.fg" },
  kitchen: { icon: <CookingPotIcon size={16} />, color: "brand.fg" },
  drawer: { icon: <LockOpenIcon size={16} />, color: "brand.fg" },
};

// costColor: green within the target, amber above it (the mockups' FC column).
const costColor = (tone: ReturnType<typeof costTone>) => (tone === "over" ? "orange.fg" : tone === "ok" ? "green.fg" : undefined);

// RestoDashboard is a restaurant's owner / admin Dasbor (card R10, mockup
// resto_dash_1): today's (or the week's, the month's) sales against the period
// before, orders and the average bill, tables in use with their turnover,
// food cost against the categories' targets, gross profit after HPP and the
// ojol commission; sales per hour beside "Perlu tindakan"; the best sellers
// with their food cost and the sales per order type. On a phone it is
// action-first: four tiles, Perlu tindakan, the best sellers.
export default function RestoDashboard() {
  const { t } = useTranslation();
  const lang = useLang();
  const [params, setParams] = useSearchParams();
  const period = readPeriod(params.get("period"));
  const w = dashboardWindows(period, localDay());
  const q = useRestoDashboard(w.now, w.before);
  const d = q.data;
  const f = d?.now;
  const p = d?.prev;

  const onPeriod = (v: Period) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (v === "today") next.delete("period");
        else next.set("period", v);
        return next;
      },
      { replace: true },
    );

  const sales = num(f?.sales);
  const orders = num(f?.orders);
  const change = changeOf(sales, num(p?.sales));
  const weekday = new Date(Date.now() - 7 * 864e5).toLocaleDateString(lang === "en" ? "en-US" : "id-ID", { weekday: "short" });
  const tone = costTone(f);
  const hours = d?.salesByHour ?? [];
  const [lo, hi] = hourSpan(hours);
  const peak = busiest(hours);
  const nowHour = new Date().getHours();
  const points = [];
  for (let h = lo; h <= hi; h++) points.push({ label: String(h), value: num(hours[h]) });
  const actions = actionLines(d?.actions ?? [], t);
  const when = t(`v2.dashboard.when.${period}`);

  return (
    <AppShell.Page>
      <PageHeader.Root>
        <PageHeader.Title>{t(`${D}title`)}</PageHeader.Title>
        <PageHeader.Actions>
          <PeriodMenu value={period} onChange={onPeriod} />
        </PageHeader.Actions>
      </PageHeader.Root>

      <SimpleGrid columns={{ base: 2, lg: 5 }} gap="3" data-testid="resto-tiles">
        <Stat
          size="md"
          label={t(`${D}sales`)}
          value={f ? shortOrFull(t, sales, lang) : undefined}
          loading={!f}
          {...(f && p && p.sales > 0n ? { delta: `${change.percent}%`, trend: change.trend } : {})}
          help={t(`${D}vs.${period}`, { day: weekday })}
          data-testid="tile-sales"
        />
        <Stat
          size="md"
          label={t(`${D}orders`)}
          value={f ? count(orders, lang) : undefined}
          loading={!f}
          help={f ? t(`${D}average`, { money: money(average(sales, orders), lang) }) : undefined}
          data-testid="tile-orders"
        />
        <Stat
          size="md"
          label={t(`${D}tables`)}
          value={d ? `${d.tablesInUse} / ${d.tablesTotal}` : undefined}
          loading={!d}
          help={d ? t(`${D}turnover`, { n: turnover(num(d.tableOrders), d.tablesTotal, lang) }) : undefined}
          data-testid="tile-tables"
        />
        <Stat
          size="md"
          label={t(`${D}foodCost`)}
          value={f ? <chakra.span color={costColor(tone)}>{f.foodSales > 0n ? pct(f.foodCostBp) : "—"}</chakra.span> : undefined}
          loading={!f}
          help={f && f.targetBp > 0 ? t(`${D}target`, { pct: pct(f.targetBp) }) : t(`${D}noTarget`)}
          data-testid="tile-food-cost"
        />
        <Stat
          size="md"
          label={t(`${D}grossProfit`)}
          value={f ? shortOrFull(t, num(f.grossProfit), lang) : undefined}
          loading={!f}
          help={t(`${D}grossHelp`)}
          hideBelow="lg"
          data-testid="tile-gross"
        />
      </SimpleGrid>

      <Grid templateColumns={{ base: "1fr", lg: "3fr 2fr" }} gap="4" mt="4">
        <Panel
          title={t(`${D}perHour`)}
          order={{ base: 2, lg: 1 }}
          hideBelow="md"
          action={peak >= 0 ? <Text textStyle="xs" color="ink.muted">{t(`${D}peak`, { h: peak })}</Text> : undefined}
        >
          <BarChart
            label={t(`${D}perHour`)}
            data={points}
            loading={q.isPending}
            highlight={period === "today" ? nowHour - lo : peak - lo}
            format={(v) => shortMoney(t, v, lang)}
            height={150}
            data-testid="hour-chart"
          />
        </Panel>
        <Panel title={t(`${D}todo`)} order={{ base: 1, lg: 2 }} action={actions.length > 0 ? <Text textStyle="xs" color="ink.muted">{actions.length}</Text> : undefined}>
          <ActionList lines={actions} loading={q.isPending} />
        </Panel>
      </Grid>

      <Grid templateColumns={{ base: "1fr", lg: "3fr 2fr" }} gap="4" mt="4">
        <Panel title={t(`${D}best`)} action={<Text textStyle="xs" color="ink.muted">{when}</Text>}>
          {(d?.topMenu ?? []).length === 0 ? (
            <Text textStyle="sm" color="ink.muted" data-testid="best-menu">
              {q.isPending ? "" : t(`${D}bestNone`)}
            </Text>
          ) : (
            <chakra.ul listStyleType="none" m="0" p="0" data-testid="best-menu">
              {d!.topMenu.map((r, i) => {
                const rf = r.figures!;
                const c = costTone(rf);
                return (
                  <chakra.li key={r.key} borderTopWidth={i === 0 ? "0" : "1px"} borderColor="border">
                    <RouterLink
                      to={`/products/${r.key}`}
                      display="flex"
                      alignItems="baseline"
                      gap="3"
                      py="2"
                      textStyle="sm"
                      color="ink"
                      _hover={{ bg: "bg.muted" }}
                    >
                      <chakra.span flex="1" minW="0" truncate fontWeight="medium">
                        {r.name}
                      </chakra.span>
                      <chakra.span color="ink.muted" flexShrink="0">
                        {t(`${D}portions`, { n: count(num(rf.portions), lang) })}
                      </chakra.span>
                      <chakra.span color="ink.muted" flexShrink="0" hideBelow="md" fontVariantNumeric="tabular-nums">
                        {money(num(rf.sales), lang)}
                      </chakra.span>
                      <chakra.span flexShrink="0" hideBelow="md" fontWeight="semibold" color={costColor(c)} minW="14" textAlign="end">
                        {t(`${D}fc`, { pct: pct(rf.foodCostBp) })}
                      </chakra.span>
                    </RouterLink>
                  </chakra.li>
                );
              })}
            </chakra.ul>
          )}
        </Panel>
        <Panel title={t(`${D}perType`)} hideBelow="md">
          {(d?.orderTypes ?? []).length === 0 ? (
            <Text textStyle="sm" color="ink.muted">
              {q.isPending ? "" : t(`${D}bestNone`)}
            </Text>
          ) : (
            <chakra.ul listStyleType="none" m="0" p="0" data-testid="per-type">
              {d!.orderTypes.map((r) => (
                <Flex as="li" key={r.key} justify="space-between" gap="3" py="1" textStyle="sm">
                  <Text color="ink.muted">{typeLabel(r.key, r.name, t)}</Text>
                  <Text fontWeight="semibold" fontVariantNumeric="tabular-nums">
                    {money(num(r.figures?.sales), lang)}
                  </Text>
                </Flex>
              ))}
            </chakra.ul>
          )}
        </Panel>
      </Grid>
    </AppShell.Page>
  );
}

function shortOrFull(t: TFunction, v: number, lang: ReturnType<typeof useLang>) {
  // Whole rupiah up to a billion; the tile shrinks long figures itself.
  return Math.abs(v) >= 1e9 ? shortMoney(t, v, lang) : money(v, lang);
}

// ActionList is "Perlu tindakan": one line per thing to do, its icon, the
// words and the page where it is done (a card per line on a phone).
function ActionList({ lines, loading }: { lines: readonly ActionLine[]; loading: boolean }) {
  const { t } = useTranslation();
  if (lines.length === 0) {
    return (
      <Text textStyle="sm" color="ink.muted" data-testid="resto-todo">
        {loading ? "" : t(`${D}todoNone`)}
      </Text>
    );
  }
  return (
    <chakra.ul listStyleType="none" m="0" p="0" display="flex" flexDirection="column" gap={{ base: "2", md: "0" }} data-testid="resto-todo">
      {lines.map((l, i) => (
        <chakra.li key={l.id} borderTopWidth={{ base: "0", md: i === 0 ? "0" : "1px" }} borderColor="border">
          <RouterLink
            to={l.href}
            display="flex"
            alignItems="center"
            gap="2.5"
            py={{ base: "3", md: "2" }}
            px={{ base: "3", md: "0" }}
            borderWidth={{ base: "1px", md: "0" }}
            borderColor="border"
            rounded={{ base: "md", md: "none" }}
            bg={{ base: "surface", md: "transparent" }}
            color="ink"
            textStyle="sm"
            _hover={{ bg: "bg.muted" }}
            data-tone={l.tone}
            data-testid={`todo-${l.id}`}
          >
            <Box color={ICONS[l.id]?.color} flexShrink="0" display="inline-flex">
              {ICONS[l.id]?.icon}
            </Box>
            <chakra.span flex="1" minW="0" fontWeight={{ base: "medium", md: "normal" }}>
              {l.text}
            </chakra.span>
            <chakra.span color="brand.fg" fontWeight="medium" hideBelow="md" flexShrink="0">
              {l.link}
            </chakra.span>
            <Box hideFrom="md" color="ink.muted" display="inline-flex">
              <ChevronRightIcon size={16} />
            </Box>
          </RouterLink>
        </chakra.li>
      ))}
    </chakra.ul>
  );
}
