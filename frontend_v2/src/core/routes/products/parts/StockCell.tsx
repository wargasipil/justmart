import { HStack } from "@chakra-ui/react";
import { StatusBadge } from "@wargasipil/san-ui-kit";
import { useTranslation } from "react-i18next";

export type StockState = "ok" | "low" | "out";

// stockState: "out" at 0 or below; "low" at or under the shop's low-stock
// threshold (Settings), the same rule as the server's ListLowStock. Without
// a threshold (the till cannot read Settings) only "out" is told.
export function stockState(stock: bigint, threshold: number | undefined): StockState {
  if (stock <= 0n) return "out";
  if (threshold !== undefined && stock <= BigInt(threshold)) return "low";
  return "ok";
}

// StockCell is the ready stock in the base unit (active warehouse), with a
// badge when it needs action: amber "Low", red "Out". `text` shows the figure
// in another unit (the "Satuan stok" choice); the badge still reads the base
// count, like the server's low-stock rule.
export function StockCell({ stock, threshold, text }: { stock: bigint; threshold: number | undefined; text?: string }) {
  const { t, i18n } = useTranslation();
  const state = stockState(stock, threshold);
  return (
    <HStack as="span" gap="2" justify="flex-end">
      <span>{text ?? stock.toLocaleString(i18n.language?.startsWith("en") ? "en-US" : "id-ID")}</span>
      {state === "out" && <StatusBadge status="failed" size="sm" label={t("v2.products.stock.out")} />}
      {state === "low" && <StatusBadge status="warning" size="sm" label={t("v2.products.stock.low")} />}
    </HStack>
  );
}
