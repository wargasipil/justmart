import { DetailPage, FactList, formatShortDate, SummaryTiles, todayOf, useT } from "@wargasipil/san-ui-kit";
import { useTranslation } from "react-i18next";

import type { User } from "@gen/user_iface/v1/users_pb";

import type { useUserWarehouses } from "../queries";
import { dateOf, nameOf } from "../words";
import { RoleBadge, UserStatusBadge } from "./Identity";

// SummaryPanel is the first tab: the warehouses the person works in (and the
// one they start in), the day the account was made, then the plain facts.
// The kit example's last sign-in, devices and "sales this month" tiles have
// no Justmart API and are left out.
export function SummaryPanel({ u, warehouses }: { u: User; warehouses: ReturnType<typeof useUserWarehouses> }) {
  const { t } = useTranslation();
  const { lang } = useT();
  const rows = warehouses.data?.rows ?? [];
  const main = rows.find((r) => r.membership.isDefault)?.warehouse;
  const added = formatShortDate(todayOf(dateOf(u.createdAt)), lang);

  return (
    <DetailPage.Panel value="summary">
      <SummaryTiles.Root mb="4">
        <SummaryTiles.Tile
          label={t("v2.users.tile.warehouses")}
          value={warehouses.data ? String(warehouses.data.total) : undefined}
          loading={warehouses.isPending}
          context={main ? t("v2.users.tile.warehousesMain", { name: main.name }) : t("v2.users.tile.noMain")}
          tone={warehouses.data?.total === 0 ? "warning" : "neutral"}
        />
        <SummaryTiles.Tile label={t("v2.users.tile.added")} value={added} />
      </SummaryTiles.Root>
      <FactList
        align="start"
        items={[
          { id: "name", label: t("users.name"), value: nameOf(u) },
          { id: "email", label: t("users.email"), value: u.email },
          { id: "role", label: t("users.role"), value: <RoleBadge role={u.role} /> },
          { id: "status", label: t("v2.users.col.status"), value: <UserStatusBadge active={u.active} /> },
        ]}
      />
    </DetailPage.Panel>
  );
}
