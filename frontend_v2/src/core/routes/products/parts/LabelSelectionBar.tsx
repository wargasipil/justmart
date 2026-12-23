import { Button, chakra, HStack } from "@chakra-ui/react";
import { icons, useDataTable } from "@wargasipil/san-ui-kit";
import { useTranslation } from "react-i18next";

// LabelSelectionBar is the products list's bulk bar (card CF3): how many are
// picked (across every page, search and filter), "Batal pilih", and the one
// bulk action, Cetak label (n). It sits inside DataTable.Root and wears the
// kit's selection styles; on desktop it is a row above the table, on phones
// the kit's sticky bottom bar (place "cards", which replaces the kit's own
// BulkBar: that one counts only and has no action slot).
export function LabelSelectionBar({ count, onClear, onPrint, place }: { count: number; onClear(): void; onPrint(): void; place: "table" | "cards" }) {
  const { t } = useTranslation();
  const { styles, view } = useDataTable();
  if (count === 0 || view !== place) return null;
  const content = (
    <>
      <chakra.span css={styles.selectionCount} data-testid="label-selected-count">
        {t("v2.products.labels.selected", { count })}
      </chakra.span>
      <Button size="sm" variant="ghost" onClick={onClear} data-testid="label-clear-selection">
        {t("v2.products.labels.clear")}
      </Button>
      <Button size="sm" colorPalette="brand" ms="auto" onClick={onPrint} data-testid="label-print-selected">
        <icons.print />
        {t("v2.products.labels.action", { count })}
      </Button>
    </>
  );
  return place === "cards" ? (
    <chakra.div css={styles.bulkBar} data-testid="label-bulk-bar">
      {content}
    </chakra.div>
  ) : (
    <HStack gap="2" wrap="wrap" data-testid="label-bulk-bar">
      {content}
    </HStack>
  );
}
