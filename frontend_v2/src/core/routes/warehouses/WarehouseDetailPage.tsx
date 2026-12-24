import { Stack } from "@chakra-ui/react";
import { AppShell, DetailPage, SanSkeleton } from "@wargasipil/san-ui-kit";
import { type MouseEvent, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams, useSearchParams } from "react-router";

import type { Warehouse } from "@gen/warehouse_iface/v1/warehouse_pb";

import { QueryArea } from "../../app/QueryArea";
import { BatchesPanel, MovementsPanel, StocktakePanel } from "../stock";
import { noDates } from "../stock/model/batchDates";
import { type BatchFilter, useQuickCounts } from "../stock/queries";
import { num, useLang } from "../transfers/format";
import { WarehouseMark } from "../transfers/parts/WarehouseSelect";
import { headerActions, tabsOf } from "./detail";
import { MainBadge, lineOf } from "./parts/WarehouseName";
import { MovesPanel } from "./parts/MovesPanel";
import { StockPanel } from "./parts/StockPanel";
import { SummaryPanel } from "./parts/SummaryPanel";
import { useWarehouse, useWarehouseStats, useWarehouseTransfers } from "./queries";
import { useWarehouseActions } from "./useWarehouseActions";
import { DOCUMENT_WIDTH } from "../../app/pageWidth";

const LIST = "/warehouses";
const NO_BATCH_FILTER: BatchFilter = { query: "", supplierId: "", manufacturerId: "", dates: noDates };

// WarehouseDetailPage is one warehouse (/warehouses/:id; the kit example's
// DetailView): the header (icon, name with "Utama", "code · address · n jenis
// obat", Mulai opname, the solid Pindahkan stok, "..."), then the rail:
// Ringkasan, the Stok group (Stok per obat, Batch, Mutasi, Opname: the last
// three are the stock screens' panels for this warehouse) and Pindah (its
// transfers). Each tab's content sits in its white card; on phones the rail is
// chips and the actions a bottom bar. The tab is in the address (?tab=stock).
export default function WarehouseDetailPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const q = useWarehouse(id);
  return (
    <AppShell.Page width={DOCUMENT_WIDTH} back={{ href: LIST, onClick: () => navigate(LIST) }}>
      <QueryArea
        query={q}
        skeleton={
          <Stack gap="4">
            <SanSkeleton shape="line" w="40%" h="8" />
            <SanSkeleton shape="block" h="48" />
          </Stack>
        }
      >
        {(w) => <WarehouseView w={w} />}
      </QueryArea>
    </AppShell.Page>
  );
}

function WarehouseView({ w }: { w: Warehouse }) {
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") ?? "summary";
  const setTab = (value: string) => setParams(value === "summary" ? {} : { tab: value }, { replace: true });
  const [movesPage, setMovesPage] = useState(0);
  const stats = useWarehouseStats([w.id]).data?.[0];
  const moves = useWarehouseTransfers(w.id, movesPage).data?.total;
  // Same requests (and cache) as the Batch panel's chips.
  const attention = useQuickCounts(w.id, NO_BATCH_FILTER).action;
  const { actions, dialogs } = useWarehouseActions(() => stats);
  const tabs = useMemo(() => tabsOf(t, stats, moves, attention), [t, stats, moves, attention]);
  const k = "v2.warehouses.";
  const subtitle = [lineOf(w), stats ? t(`${k}kindsCount`, { n: num(stats.productCount, lang) }) : ""].filter(Boolean).join(" · ");

  return (
    <>
      <DetailPage.Root tabs={tabs} value={tab} onValueChange={({ value }) => setTab(value)}>
        <DetailPage.Header
          back={{
            label: t(`${k}detail.back`),
            href: LIST,
            onClick: (e: MouseEvent<HTMLAnchorElement>) => {
              e.preventDefault();
              navigate(LIST);
            },
          }}
          media={<WarehouseMark main={w.isDefault} />}
          title={w.name}
          status={w.isDefault ? <MainBadge /> : undefined}
          subtitle={subtitle}
          actions={headerActions(t, w, {
            move: () => actions.move(w),
            count: () => navigate(`/inventory/stocktake?start=${encodeURIComponent(w.id)}`),
            edit: () => actions.edit(w),
            makeMain: () => actions.makeMain(w),
            archive: () => actions.archive(w),
          })}
        />
        <DetailPage.Tabs>
          <SummaryPanel w={w} stats={stats} />
          <StockPanel w={w} />
          {/* The stock builder's panels render their own DetailPage.Panel. */}
          <BatchesPanel warehouseId={w.id} warehouseName={w.name} value="batches" />
          <MovementsPanel warehouseId={w.id} warehouseName={w.name} value="movements" />
          <StocktakePanel warehouseId={w.id} warehouseName={w.name} value="counts" />
          <MovesPanel w={w} page={movesPage} onPageChange={setMovesPage} />
        </DetailPage.Tabs>
      </DetailPage.Root>
      {dialogs}
    </>
  );
}
