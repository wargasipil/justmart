import { Grid, Heading, Stack } from "@chakra-ui/react";
import { useTranslation } from "react-i18next";

import DashboardTile from "../../components/DashboardTile";
import { formatMoney, formatUnix } from "../../lib/format";
import { useTodaySnapshotQuery } from "../../queries/sales";

// CASHIER / APOTEKER: my shift.
export default function MyShift({ cashierUserId }: { cashierUserId: string }) {
  const { t } = useTranslation();
  const snapQ = useTodaySnapshotQuery({ cashierUserId });

  const revenue = Number(snapQ.data?.revenue ?? 0n);
  const saleCount = Number(snapQ.data?.saleCount ?? 0n);
  const itemsSold = Number(snapQ.data?.itemsSold ?? 0n);
  const lastUnix = Number(snapQ.data?.lastSaleUnix ?? 0n);

  return (
    <Stack gap={5}>
      <Heading size="md">{t("dashboard.section.myShift")}</Heading>
      <Grid templateColumns={{ base: "1fr", md: "repeat(2, 1fr)", lg: "repeat(4, 1fr)" }} gap={4}>
        <DashboardTile label={t("dashboard.tile.myRevenue")} value={formatMoney(revenue)} to="/orders" />
        <DashboardTile label={t("dashboard.tile.mySales")} value={String(saleCount)} to="/orders" />
        <DashboardTile label={t("dashboard.tile.myItems")} value={String(itemsSold)} to="/orders" />
        <DashboardTile
          label={t("dashboard.tile.myLastSale")}
          value={lastUnix > 0 ? formatUnix(lastUnix) : t("dashboard.tile.lastSaleNone")}
          to="/orders"
        />
      </Grid>
    </Stack>
  );
}
