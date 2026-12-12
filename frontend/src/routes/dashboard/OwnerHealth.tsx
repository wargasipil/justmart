import { Grid, Heading, Stack } from "@chakra-ui/react";
import { useTranslation } from "react-i18next";

import ChartCard from "../../components/ChartCard";
import DashboardTile from "../../components/DashboardTile";
import TrendChart from "../../components/TrendChart";
import { metricById } from "../../lib/analytics/catalogue";
import { DEFAULT_REPORT_PARAMS } from "../../lib/analytics/remembered";
import { formatMoney } from "../../lib/format";
import { DASHBOARD_SALES_METRIC, useDashboardSalesQuery } from "../../queries/analyticReport";
import { useExpiringSoonCountQuery } from "../../queries/batches";
import { useLowStockQuery } from "../../queries/products";
import { fieldLabel } from "../analytics/labels";

/** The report the profit tile opens: Sales by day, last 30 days (the report's default). */
const SALES_REPORT_LINK = `/analytics?${DEFAULT_REPORT_PARAMS}`;

// OWNER: business health. Revenue, profit, sales, items, basket and the 7-day trend are the Sales and Product sales
// metrics (CLAUDE.md "Analytics"): a refund counts on its own day on every tile alike, so they always agree.
export default function OwnerHealth() {
  const { t } = useTranslation();
  const lowStockQ = useLowStockQuery();
  const expiringQ = useExpiringSoonCountQuery(30);
  const { today, trend: trendData, trendLoading } = useDashboardSalesQuery();
  const salesDef = metricById(DASHBOARD_SALES_METRIC);

  const { revenue, profit, sales: saleCount, items: itemsSold } = today;
  const avgBasket = saleCount > 0 ? Math.round(revenue / saleCount) : 0;

  const lowStockCount = lowStockQ.data?.total ?? 0;
  const expiringCount = expiringQ.count;

  return (
    <Stack gap={5}>
      <Heading size="md">{t("dashboard.section.ownerHealth")}</Heading>
      <Grid templateColumns={{ base: "1fr", md: "repeat(3, 1fr)" }} gap={4}>
        <DashboardTile label={t("dashboard.tile.revenueToday")} value={formatMoney(revenue)} to="/orders" />
        <DashboardTile label={t("dashboard.tile.profitToday")} value={formatMoney(profit)} to={SALES_REPORT_LINK} />
        <DashboardTile label={t("dashboard.tile.salesToday")} value={String(saleCount)} to="/orders" />
        <DashboardTile label={t("dashboard.tile.itemsToday")} value={String(itemsSold)} to="/orders" />
        <DashboardTile label={t("dashboard.tile.avgBasket")} value={formatMoney(avgBasket)} to="/orders" />
        <DashboardTile
          label={t("dashboard.tile.lowStock")}
          value={String(lowStockCount)}
          to="/products"
          tone={lowStockCount > 0 ? "danger" : "default"}
        />
        <DashboardTile
          label={t("dashboard.tile.expiring30d")}
          value={String(expiringCount)}
          to="/inventory/batches"
          tone={expiringCount > 0 ? "warning" : "default"}
        />
      </Grid>
      <ChartCard
        title={t("dashboard.trend.last7d")}
        isLoading={trendLoading}
        isEmpty={trendData.length === 0}
      >
        <TrendChart
          data={trendData}
          xKey="day"
          money
          series={[
            {
              dataKey: "revenue",
              label: salesDef ? fieldLabel(t, salesDef, "revenue") : t("analytics.field.revenue"),
              colorIndex: 0,
            },
          ]}
        />
      </ChartCard>
    </Stack>
  );
}
