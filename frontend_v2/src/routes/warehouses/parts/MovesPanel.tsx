import { useBreakpointValue } from "@chakra-ui/react";
import { DataTable, DetailPage, EmptyState } from "@wargasipil/san-ui-kit";
import { RepeatIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import type { Warehouse } from "@gen/warehouse_iface/v1/warehouse_pb";

import { QueryArea } from "../../../app/QueryArea";
import { TableSkeleton } from "../../suppliers/parts/Skeletons";
import { transferColumns } from "../../transfers/columns";
import { num, useLang } from "../../transfers/format";
import { Pager } from "../../transfers/parts/Pager";
import { RequestsEmpty } from "../../transfers/parts/RequestsEmpty";
import { TransferQuick } from "../../transfers/parts/TransferQuick";
import { PAGE_SIZE as REQ_PAGE_SIZE, useUserNames } from "../../transfers/queries";
import { requestColumns } from "../../transfers/requestColumns";
import { useRequestList, useRequestSummary } from "../../transfers/requestQueries";
import { chipCounts, type Quick, quicksFor } from "../../transfers/requests";
import { PAGE_SIZE, useWarehouseTransfers } from "../queries";

const k = "v2.warehouses.moves.";

// MovesPanel is "Pindah stok": the transfers from or to this warehouse
// (ListTransfers with warehouse_id = this one), newest first, server paged,
// and behind the status chips the transfer REQUESTS touching it ("Perlu
// persetujuan" amber while any waits for this viewer). A row opens the
// transfer or the request. The panel's count is the transfers' (the default
// chip), like the rail.
export function MovesPanel({ w, page, onPageChange }: { w: Warehouse; page: number; onPageChange(p: number): void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const phone = useBreakpointValue({ base: true, md: false }, { ssr: false }) ?? false;
  const quicks = quicksFor(true);
  const [quick, setQuick] = useState<Quick>(quicks.start);
  const [reqPage, setReqPage] = useState(0);
  const showTransfers = quick === "transfers";
  const q = useWarehouseTransfers(w.id, page);
  const scope = { warehouseId: w.id, query: "", period: null };
  const reqQ = useRequestList({ ...scope, quick, page: reqPage }, !showTransfers);
  const summary = useRequestSummary(scope).data;
  const names = useUserNames((q.data?.rows ?? []).map((r) => r.createdBy)).data;
  const columns = useMemo(() => transferColumns({ t, lang, names, phone }), [t, lang, names, phone]);
  const reqColumns = useMemo(() => requestColumns({ t, lang, phone }), [t, lang, phone]);
  const chips = (
    <TransferQuick
      items={quicks.items}
      value={quick}
      counts={chipCounts(summary, q.data?.total)}
      onChange={(v) => {
        setQuick(v);
        setReqPage(0);
      }}
    />
  );

  return (
    <DetailPage.Panel value="moves" count={q.data ? t(`${k}count`, { n: num(q.data.total, lang) }) : undefined}>
      {chips}
      {showTransfers ? (
        <>
          <QueryArea query={q} refreshing={q.isPlaceholderData} skeleton={<TableSkeleton picture={false} />}>
            {(data) => (
              <DataTable.Root
                rows={data.rows}
                columns={columns}
                rowKey={(r) => r.id}
                pageSize={PAGE_SIZE}
                onRowClick={(r) => navigate(`/inventory/transfers/${r.id}`)}
                label={t(`${k}label`, { name: w.name })}
                size="sm"
              >
                <DataTable.Table
                  empty={
                    <EmptyState.Root size="sm">
                      <EmptyState.Indicator>
                        <RepeatIcon />
                      </EmptyState.Indicator>
                      <EmptyState.Title>{t(`${k}empty`)}</EmptyState.Title>
                      <EmptyState.Description>{t(`${k}emptyHint`)}</EmptyState.Description>
                    </EmptyState.Root>
                  }
                />
              </DataTable.Root>
            )}
          </QueryArea>
          <Pager page={page} pageSize={PAGE_SIZE} total={q.data?.total ?? 0} onPageChange={onPageChange} />
        </>
      ) : (
        <>
          <QueryArea query={reqQ} refreshing={reqQ.isPlaceholderData} skeleton={<TableSkeleton picture={false} />}>
            {(data) => (
              <DataTable.Root
                rows={data.rows}
                columns={reqColumns}
                rowKey={(r) => r.id}
                pageSize={REQ_PAGE_SIZE}
                onRowClick={(r) => navigate(`/inventory/transfers/requests/${r.id}`)}
                label={t(`v2.transfers.quick.${quick}`)}
                size="sm"
              >
                <DataTable.Table empty={<RequestsEmpty quick={quick} filtered={false} size="sm" />} />
              </DataTable.Root>
            )}
          </QueryArea>
          <Pager page={reqPage} pageSize={REQ_PAGE_SIZE} total={reqQ.data?.total ?? 0} onPageChange={setReqPage} />
        </>
      )}
    </DetailPage.Panel>
  );
}
