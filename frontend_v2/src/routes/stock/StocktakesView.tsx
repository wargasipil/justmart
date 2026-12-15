import { Button, chakra, Stack } from "@chakra-ui/react";
import { type Column, DataTable, EmptyState, QuickFilter, StatusBadge } from "@wargasipil/san-ui-kit";
import { ClipboardListIcon, PlayIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import type { StocktakeSession } from "@gen/stocktake_iface/v1/stocktake_pb";

import { QueryArea } from "../../app/QueryArea";
import type { StockViewProps } from "./BatchesView";
import { num, unixDate, useLang } from "./format";
import { statusBadge } from "./model/count";
import { useStocktakeSummary, useStocktakes, useUserRefs } from "./queries";
import { PhoneFilters } from "./parts/Filters";
import { TableSkeleton } from "./parts/Skeleton";
import { ServerPager, WarehousePicker } from "./parts/Toolbar";

type Col = "name" | "status" | "progress" | "created" | "completed" | "action";
type StatusChip = "all" | "DRAFT" | "COMPLETED" | "VOIDED";
const chipsOrder: readonly StatusChip[] = ["all", "DRAFT", "COMPLETED", "VOIDED"];

// StocktakesView is the Stok opname list: one row per session of the
// warehouse with its state (running, finished, cancelled), how far it is,
// when and by whom it started; a running one has the fast "Lanjutkan". A
// row opens its counting sheet (read-only once finished or cancelled).
export function StocktakesView({ warehouseId, picker, pageSize, panel, frame }: StockViewProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const [status, setStatus] = useState<StatusChip>("all");
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [warehouseId]);

  const listQ = useStocktakes(warehouseId, status === "all" ? "" : status, page, pageSize);
  const summary = useStocktakeSummary(warehouseId).data;
  const rows = listQ.data?.rows ?? [];
  const users = useUserRefs(rows.map((s) => s.createdBy));
  const open = (s: StocktakeSession) => navigate(`/inventory/stocktake/${s.id}`);
  const counts: Record<StatusChip, number | undefined> = summary
    ? {
        DRAFT: summary.draftCount,
        COMPLETED: summary.completedCount,
        VOIDED: summary.voidedCount,
        all: summary.draftCount + summary.completedCount + summary.voidedCount,
      }
    : { all: undefined, DRAFT: undefined, COMPLETED: undefined, VOIDED: undefined };

  const columns = useMemo<Column<StocktakeSession, Col>[]>(() => {
    const c = (k: string) => t(`v2.stock.st.col.${k}`);
    return [
      { key: "name", header: c("name"), sortable: false, cell: (s) => s.name, card: "title" },
      {
        key: "status",
        header: c("status"),
        sortable: false,
        cell: (s) => <StatusBadge size="sm" status={statusBadge(s.status)} label={t(`v2.stock.st.statuses.${s.status}`)} />,
        card: "badge",
      },
      {
        key: "progress",
        header: c("progress"),
        sortable: false,
        cell: (s) => (
          <Stack as="span" gap="0">
            <span>{t("v2.stock.st.progress", { counted: num(s.countedCount, lang), total: num(s.lineCount, lang) })}</span>
            {s.varianceCount > 0 && (
              <chakra.span textStyle="xs" color="red.fg" fontWeight="semibold">
                {t("v2.stock.st.diffs", { n: num(s.varianceCount, lang) })}
              </chakra.span>
            )}
          </Stack>
        ),
      },
      {
        key: "created",
        header: c("created"),
        sortable: false,
        cell: (s) => {
          const by = users?.get(s.createdBy);
          return (
            <Stack as="span" gap="0">
              <span>{unixDate(s.createdAt, lang)}</span>
              {by && (
                <chakra.span textStyle="xs" color="ink.muted">
                  {by.name || by.email}
                </chakra.span>
              )}
            </Stack>
          );
        },
      },
      { key: "completed", header: c("completed"), sortable: false, cell: (s) => unixDate(s.completedAt || s.voidedAt, lang), card: "hidden" },
      {
        key: "action",
        header: "",
        sortable: false,
        cell: (s) =>
          s.status === "DRAFT" ? (
            <Button
              size="sm"
              variant="outline"
              w={{ base: "full", md: "auto" }}
              onClick={(e) => {
                e.stopPropagation();
                open(s);
              }}
            >
              <PlayIcon />
              {t("v2.stock.st.resume")}
            </Button>
          ) : null,
        card: "action",
        width: "10rem",
      },
    ];
    // open only navigates
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, lang, users]);

  const body = (
    <>
      <DataTable.Root<StocktakeSession, Col>
        rows={rows}
        columns={columns}
        rowKey={(s) => s.id}
        pageSize={pageSize}
        onRowClick={open}
        label={t("v2.stock.st.label")}
        surface={panel ? "plain" : undefined}
        size={panel ? "sm" : undefined}
        data-testid="stocktake-list"
      >
        {picker?.many && (
          <DataTable.Toolbar>
            <PhoneFilters groups={[picker.group]} count={0} onReset={() => undefined} />
            <WarehousePicker group={picker.group} many={picker.many} />
          </DataTable.Toolbar>
        )}
        <QuickFilter
          label={t("v2.stock.st.status")}
          value={status}
          onValueChange={({ value }) => {
            setStatus(value as StatusChip);
            setPage(1);
          }}
          items={chipsOrder.map((s) => ({
            value: s,
            label: t(`v2.stock.st.statuses.${s}`),
            count: counts[s],
            tone: s === "DRAFT" && (counts.DRAFT ?? 0) > 0 ? "action" : "plain",
          }))}
        />
        <QueryArea query={listQ} refreshing={listQ.isPlaceholderData} skeleton={<TableSkeleton />}>
          {() => (
            <DataTable.Table
              empty={
                <EmptyState.Root size="sm">
                  <EmptyState.Indicator>
                    <ClipboardListIcon />
                  </EmptyState.Indicator>
                  <EmptyState.Title>{t("v2.stock.st.empty")}</EmptyState.Title>
                  <EmptyState.Description>{t("v2.stock.st.emptyHint")}</EmptyState.Description>
                </EmptyState.Root>
              }
            />
          )}
        </QueryArea>
      </DataTable.Root>
      <ServerPager page={page} pageSize={pageSize} total={listQ.data?.total ?? 0} onPageChange={setPage} />
    </>
  );
  return <>{frame(counts.all, body)}</>;
}
