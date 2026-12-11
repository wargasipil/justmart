import { Grid, Heading, Stack } from "@chakra-ui/react";
import { useTranslation } from "react-i18next";

import DashboardTile from "../../components/DashboardTile";
import { useExpiringSoonCountQuery } from "../../queries/batches";
import { useActiveRxCountQuery } from "../../queries/prescriptions";
import { useLowStockQuery } from "../../queries/products";
import { useBusinessMode } from "../../queries/settings";

// PHARMACIST (Admin): inventory health.
export default function InventoryHealth() {
  const { t } = useTranslation();
  const { isPharmacy } = useBusinessMode();
  const lowStockQ = useLowStockQuery();
  const expiringQ = useExpiringSoonCountQuery(30);
  // Active Rx count only matters in pharmacy mode; skip the query in retail.
  const activeRxQ = useActiveRxCountQuery(isPharmacy);

  const lowStockCount = lowStockQ.data?.total ?? 0;

  return (
    <Stack gap={5}>
      <Heading size="md">{t("dashboard.section.inventoryHealth")}</Heading>
      <Grid templateColumns={{ base: "1fr", md: isPharmacy ? "repeat(3, 1fr)" : "repeat(2, 1fr)" }} gap={4}>
        <DashboardTile
          label={t("dashboard.tile.lowStock")}
          value={String(lowStockCount)}
          to="/products"
          tone={lowStockCount > 0 ? "danger" : "default"}
        />
        <DashboardTile
          label={t("dashboard.tile.expiring30d")}
          value={String(expiringQ.count)}
          to="/inventory/batches"
          tone={expiringQ.count > 0 ? "warning" : "default"}
        />
        {isPharmacy && (
          <DashboardTile
            label={t("dashboard.tile.activeRx")}
            value={String(activeRxQ.count)}
            to="/prescriptions"
          />
        )}
      </Grid>
    </Stack>
  );
}
