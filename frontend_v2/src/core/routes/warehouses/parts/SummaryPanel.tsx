import { DetailPage, FactList, SummaryTiles } from "@wargasipil/san-ui-kit";
import { useTranslation } from "react-i18next";

import type { Warehouse } from "@gen/warehouse_iface/v1/warehouse_pb";

import { num, unixDate, useLang } from "../../transfers/format";
import { moneyText } from "../columns";
import type { Stats } from "../model";
import { UsersCard } from "./UsersCard";

// SummaryPanel is the first tab (the kit example's SummaryPanel): tiles for
// what people open a warehouse for (jenis obat in stock, nilai stok at cost,
// how many are low, lots expiring within 90 days with the expired ones), the
// plain facts, then the people with access (OWNER: grant, revoke, default).
export function SummaryPanel({ w, stats }: { w: Warehouse; stats?: Stats }) {
  const { t } = useTranslation();
  const lang = useLang();
  const k = "v2.warehouses.";
  const v = (n: number | undefined) => (n === undefined ? "—" : num(n, lang));

  return (
    <DetailPage.Panel value="summary">
      {/* 2x2 until the panel is wide: four tiles side by side cut a
          million-rupiah stock value ("Rp 4.310....") at 1280 px. */}
      <SummaryTiles.Root mb="4" gridTemplateColumns={{ base: "repeat(2, minmax(0, 1fr))", "2xl": "repeat(4, minmax(0, 1fr))" }}>
        <SummaryTiles.Tile label={t(`${k}tile.kinds`)} value={v(stats?.productCount)} context={t(`${k}tile.kindsContext`)} />
        <SummaryTiles.Tile
          label={t(`${k}tile.value`)}
          value={stats ? moneyText(stats.stockValue, lang) : "—"}
          context={t(`${k}tile.valueContext`)}
        />
        <SummaryTiles.Tile
          label={t(`${k}tile.low`)}
          value={v(stats?.lowStockCount)}
          context={t(`${k}tile.lowContext`)}
          tone={stats && stats.lowStockCount > 0 ? "warning" : undefined}
        />
        <SummaryTiles.Tile
          label={t(`${k}tile.soon`)}
          value={v(stats?.expiringSoonCount)}
          context={t(`${k}tile.soonContext`, { expired: v(stats?.expiredCount) })}
          tone={stats && stats.expiredCount + stats.expiringSoonCount > 0 ? "warning" : undefined}
        />
      </SummaryTiles.Root>
      <FactList
        align="start"
        items={[
          { id: "code", label: t(`${k}fact.code`), value: w.code },
          { id: "address", label: t(`${k}fact.address`), value: w.address || "—" },
          { id: "phone", label: t(`${k}fact.phone`), value: w.phone || "—" },
          { id: "main", label: t(`${k}fact.main`), value: t(w.isDefault ? `${k}fact.isMain` : `${k}fact.notMain`) },
          { id: "status", label: t(`${k}fact.status`), value: w.active ? t(`${k}active`) : t(`${k}archived`) },
          { id: "added", label: t(`${k}fact.added`), value: unixDate(w.createdAt, lang) },
        ]}
      />
      <UsersCard w={w} />
    </DetailPage.Panel>
  );
}
