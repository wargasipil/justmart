import { SummaryTiles, formatMoney, useT } from "@wargasipil/san-ui-kit";
import { useTranslation } from "react-i18next";

import type { GetProductsSummaryResponse } from "@gen/inventory_iface/v1/product_pb";

// SummaryRow is the old list's stat row above the table, over EVERY product
// matching the filters (GetProductsSummary), not the page: ready stock and
// on-order stock, each with its value at cost. Counts add base units across
// products. Cost is readable by every role (canSeeCost), so every role sees
// it. Hidden on phones, as in the old list (the list is what a phone visit
// is for).
export function SummaryRow({ data, loading }: { data: GetProductsSummaryResponse | undefined; loading: boolean }) {
  const { t } = useTranslation();
  const { lang } = useT();
  const count = (n: bigint | undefined) => (n ?? 0n).toLocaleString(lang === "en" ? "en-US" : "id-ID");
  const money = (n: bigint | undefined) => formatMoney(Number(n ?? 0n), lang);
  return (
    <SummaryTiles.Root hideBelow="md" mb="4">
      <SummaryTiles.Tile label={t("inventory.products.summary.ready")} value={count(data?.readyStock)} loading={loading} />
      <SummaryTiles.Tile label={t("inventory.products.summary.readyValue")} value={money(data?.readyValuation)} loading={loading} />
      <SummaryTiles.Tile label={t("inventory.products.summary.onOrder")} value={count(data?.onOrderStock)} loading={loading} />
      <SummaryTiles.Tile
        label={t("inventory.products.summary.onOrderValue")}
        value={money(data?.onOrderValuation)}
        loading={loading}
      />
    </SummaryTiles.Root>
  );
}
