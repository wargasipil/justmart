import { StatusBadge } from "@wargasipil/san-ui-kit";
import { useTranslation } from "react-i18next";

import type { Batch } from "@gen/inventory_iface/v1/batch_pb";

import { hasNoExpiry } from "../../../lib/expiry";

import { expiryLevel, monthsLeft } from "../model/expiry";

export const levelOf = (b: Pick<Batch, "expiryDate" | "expirySource">) => expiryLevel(b.expiryDate, hasNoExpiry(b));

// ExpiryBadge marks a lot near its end: red "Kedaluwarsa" and "< 1 bln",
// amber "2 bln" within three months; nothing for the rest (kit stock example).
export function ExpiryBadge({ b }: { b: Pick<Batch, "expiryDate" | "expirySource"> }) {
  const { t } = useTranslation();
  const level = levelOf(b);
  if (level === "ok" || level === "none") return null;
  if (level === "soon") return <StatusBadge status="warning" size="sm" label={t("v2.stock.exp.months", { n: monthsLeft(b.expiryDate) })} />;
  return <StatusBadge status="failed" size="sm" label={level === "expired" ? t("v2.stock.exp.expired") : t("v2.stock.exp.month")} />;
}
