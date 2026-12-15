import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import type { Column, Labels } from "./models/shared";

// useLabels names the statements' rows from routes/reports/texts.*.json; a
// line a CaLK note explains reads "Piutang usaha (Cat. 4)".
export function useLabels(): Labels {
  const { t } = useTranslation();
  return useMemo(
    () => ({
      text: (key: string, vars?: Record<string, string | number>) => t(`v2.reports.${key}`, vars ?? {}),
      noted: (label: string, n: number) => t("v2.reports.noteRef", { label, n }),
    }),
    [t],
  );
}

// zipColumns pairs the column headings with the API answers, or gives
// undefined while they do not match yet (compare just switched).
export function zipColumns<D>(columns: readonly Column<D>["column"][], data: readonly D[] | undefined): Column<D>[] | undefined {
  if (!data || data.length !== columns.length) return undefined;
  return columns.map((column, i) => ({ column, data: data[i] }));
}
