import { QuickFilter } from "@wargasipil/san-ui-kit";
import { useTranslation } from "react-i18next";

import type { Quick } from "../requests";

export interface TransferQuickProps {
  items: readonly Quick[];
  value: Quick;
  counts: Partial<Record<Quick, number>>;
  onChange(q: Quick): void;
}

// TransferQuick is Pindah stok's status chips: "Selesai dipindah" (the
// transfers, owner/admin), "Perlu persetujuan" (amber while it holds any: the
// waiting requests the viewer may decide), then Menunggu, Disetujui, Ditolak,
// Dibatalkan. On phones the kit folds them into one status button.
export function TransferQuick({ items, value, counts, onChange }: TransferQuickProps) {
  const { t } = useTranslation();
  return (
    <QuickFilter
      label={t("v2.transfers.quick.label")}
      value={value}
      onValueChange={({ value: v }) => onChange(v as Quick)}
      items={items.map((q) => ({
        value: q,
        label: t(`v2.transfers.quick.${q}`),
        count: counts[q],
        tone: q === "approve" && (counts.approve ?? 0) > 0 ? "action" : "plain",
      }))}
      data-testid="transfer-quick"
    />
  );
}
