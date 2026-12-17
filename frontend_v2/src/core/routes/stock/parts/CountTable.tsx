import { Button, chakra, HStack } from "@chakra-ui/react";
import { DataTable, EmptyState, QuickFilter } from "@wargasipil/san-ui-kit";
import { CheckIcon } from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import type { StocktakeLine } from "@gen/stocktake_iface/v1/stocktake_pb";

import { useLang } from "../format";
import { type LineState, lineStates, type Progress, rowsOf } from "../model/count";
import type { CountEdit } from "./CountInput";
import { type CntColumn, countColumns, type LineActions } from "./countColumns";

export interface CountTableProps {
  name: string;
  lines: readonly StocktakeLine[];
  progress: Progress;
  quick: LineState;
  onQuick(q: LineState): void;
  scanned: readonly string[];
  touched: ReadonlySet<string>;
  edit: CountEdit;
  actions: LineActions;
  readOnly: boolean;
  page: number;
  onPage(page: number): void;
  onPause(): void;
  onFinish(): void;
}

const SHEET_PAGE = 50;

// CountTable is the count sheet on desktop (kit stock example CountTable):
// the chips Belum dihitung / Selisih / Cocok with their counts, the open
// table with a number field per line, and the footer bar (saved
// automatically, Jeda, the solid Selesaikan opname) closing the card.
export function CountTable(p: CountTableProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const columns = useMemo(
    () => countColumns({ t, lang, edit: p.edit, actions: p.actions, readOnly: p.readOnly }),
    [t, lang, p.edit, p.actions, p.readOnly],
  );
  const rows = useMemo(() => rowsOf(p.lines, p.quick, p.scanned, p.touched), [p.lines, p.quick, p.scanned, p.touched]);

  return (
    <DataTable.Root<StocktakeLine, CntColumn>
      rows={rows}
      columns={columns}
      rowKey={(l) => l.id}
      page={p.page}
      onPageChange={({ page }) => p.onPage(page)}
      pageSize={SHEET_PAGE}
      label={t("v2.stock.cnt.linesLabel", { name: p.name })}
      size="sm"
      data-testid="count-table"
    >
      <QuickFilter
        label={t("v2.stock.cnt.quick")}
        value={p.quick}
        onValueChange={({ value }) => p.onQuick(value as LineState)}
        items={lineStates.map((s) => ({
          value: s,
          label: t(`v2.stock.cnt.q.${s}`),
          count: p.progress[s],
          tone: s === "diff" && p.progress.diff > 0 ? "action" : "plain",
        }))}
      />
      <DataTable.Table
        empty={
          <EmptyState.Root size="sm">
            <EmptyState.Title>{p.lines.length === 0 ? t("v2.stock.cnt.noLines") : t("v2.stock.cnt.empty")}</EmptyState.Title>
            {p.lines.length > 0 && <EmptyState.Description>{t("v2.stock.cnt.emptyHint")}</EmptyState.Description>}
          </EmptyState.Root>
        }
      />
      <DataTable.Pagination />
      {!p.readOnly && (
        <HStack justify="space-between" gap="3" mt="3" pt="3" borderTopWidth="1px" position="sticky" bottom="0" bg="bg" data-testid="count-bar">
          <chakra.span textStyle="sm" color="ink.muted">
            {t("v2.stock.cnt.saved")}
          </chakra.span>
          <HStack gap="2">
            <Button variant="ghost" onClick={p.onPause} data-testid="count-pause">
              {t("v2.stock.cnt.pause")}
            </Button>
            <Button colorPalette="brand" onClick={p.onFinish} data-testid="count-finish">
              <CheckIcon />
              {t("v2.stock.cnt.finish")}
            </Button>
          </HStack>
        </HStack>
      )}
    </DataTable.Root>
  );
}
