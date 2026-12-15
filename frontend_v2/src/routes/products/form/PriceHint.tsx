import { chakra, HStack, Input } from "@chakra-ui/react";
import { formatMoney, useT } from "@wargasipil/san-ui-kit";
import { useState } from "react";
import { useTranslation } from "react-i18next";

// Markup / margin, ported from the old frontend's lib/pricing.ts: markup % is
// over COST, margin % over SELL; money is whole rupiah.
export function marginPct(sell: number, cost: number): number | null {
  if (cost <= 0 || sell <= 0) return null;
  return ((sell - cost) / sell) * 100;
}

export function priceFromMarkup(cost: number, markupPct: number): number {
  if (cost <= 0 || !Number.isFinite(markupPct)) return 0;
  return Math.round(cost * (1 + markupPct / 100));
}

// PriceHint sits under a price on the EDIT page when the product has a
// reference cost (its latest batch's cost per base unit x the unit's factor):
// a "set the price from a markup %" box and the live cost and margin. A new
// product has no batch, so no cost and no hint.
export function PriceHint({ cost, sell, onPrice }: { cost: number; sell: number | null; onPrice(price: number): void }) {
  const { t } = useTranslation();
  const { lang } = useT();
  const [markup, setMarkup] = useState("");
  if (cost <= 0) return null;
  const m = marginPct(sell ?? 0, cost);
  return (
    <HStack gap="2" textStyle="xs" color="ink.muted" wrap="wrap" mt="1">
      <chakra.label display="inline-flex" alignItems="center" gap="1">
        {t("inventory.products.markup")}
        <Input
          size="2xs"
          w="14"
          inputMode="decimal"
          value={markup}
          onChange={(e) => {
            setMarkup(e.target.value);
            const pct = Number(e.target.value.replace(",", "."));
            if (e.target.value.trim() !== "" && Number.isFinite(pct)) onPrice(priceFromMarkup(cost, pct));
          }}
        />
        %
      </chakra.label>
      <span>
        {t("inventory.products.costLabel")} {formatMoney(cost, lang)}
        {m !== null ? ` · ${t("inventory.products.marginPct", { pct: m.toFixed(0) })}` : ""}
      </span>
    </HStack>
  );
}
