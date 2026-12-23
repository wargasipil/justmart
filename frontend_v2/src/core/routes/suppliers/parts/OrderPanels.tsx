import { DataTable, DetailPage, EmptyState } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { ClipboardListIcon, WalletIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import type { Supplier } from "@gen/inventory_iface/v1/supplier_pb";
import type { PurchaseOrder } from "@gen/purchasing_iface/v1/order_pb";

import { QueryArea } from "../../../app/QueryArea";
import { PAGE_SIZE, useLang } from "../format";
import { useSupplierBills, useSupplierOrders } from "../queries";
import { type BillActions, type BillColumn, billColumns, type OrderColumn, orderColumns } from "../tables";
import { byDue } from "./PayDialog";
import { Pager } from "./Pager";
import { TableSkeleton } from "./Skeletons";

// OrdersPanel is the Orders (PO) tab: every PO to this supplier in this
// warehouse, newest first (the server's order), paged by the server. A row
// opens the PO.
export function OrdersPanel({ s }: { s: Supplier }) {
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const [page, setPage] = useState(0);
  const q = useSupplierOrders(s.id, page);
  const columns = useMemo(() => orderColumns(t, lang), [t, lang]);
  return (
    <DetailPage.Panel value="orders">
      <QueryArea query={q} refreshing={q.isPlaceholderData} skeleton={<TableSkeleton picture={false} />}>
        {(data) => (
          <>
            <DataTable.Root<PurchaseOrder, OrderColumn>
              rows={data.rows}
              columns={columns}
              rowKey={(o) => o.id}
              pageSize={PAGE_SIZE}
              onRowClick={(o) => navigate(`/purchasing/${o.id}`)}
              label={t("v2.suppliers.orders.label", { name: s.name })}
              size="sm"
            >
              <DataTable.Table
                empty={
                  <EmptyState.Root size="sm">
                    <EmptyState.Indicator>
                      <ClipboardListIcon />
                    </EmptyState.Indicator>
                    <EmptyState.Title>{t("v2.suppliers.orders.empty")}</EmptyState.Title>
                    <EmptyState.Description>{t("v2.suppliers.orders.emptyHint")}</EmptyState.Description>
                  </EmptyState.Root>
                }
              />
            </DataTable.Root>
            <Pager page={page} pageSize={PAGE_SIZE} total={data.total} onPageChange={setPage} />
          </>
        )}
      </QueryArea>
    </DetailPage.Panel>
  );
}

export interface BillsPanelProps {
  s: Supplier;
  onPay(poId: string): void;
}

// BillsPanel is the Bills & pay tab: the POs with something left to pay (the
// due first), with the due day in red once it has passed, what is left and
// Pay. Paid POs are not bills any more; they stay on the Orders tab.
export function BillsPanel({ s, onPay }: BillsPanelProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const q = useSupplierBills(s.id);
  const actions = useMemo<BillActions>(
    () => ({
      pay: (po) => onPay(po.id),
      open: (po) => navigate(`/purchasing/${po.id}`),
      copy: (po) => {
        void navigator.clipboard?.writeText(po.poNo).catch(() => undefined);
        notify(t("v2.suppliers.bill.copied"), "success", po.poNo);
      },
    }),
    [onPay, navigate, t],
  );
  const columns = useMemo(() => billColumns(t, lang, actions, true), [t, lang, actions]);
  return (
    <DetailPage.Panel value="bills">
      <QueryArea query={q} skeleton={<TableSkeleton picture={false} rows={3} />}>
        {(data) => (
          <DataTable.Root<PurchaseOrder, BillColumn>
            rows={[...data.rows].sort(byDue)}
            columns={columns}
            rowKey={(po) => po.id}
            onRowClick={(po) => navigate(`/purchasing/${po.id}`)}
            label={t("v2.suppliers.bill.label", { name: s.name })}
            size="sm"
          >
            <DataTable.Table
              empty={
                <EmptyState.Root size="sm">
                  <EmptyState.Indicator>
                    <WalletIcon />
                  </EmptyState.Indicator>
                  <EmptyState.Title>{t("v2.suppliers.bill.empty")}</EmptyState.Title>
                  <EmptyState.Description>{t("v2.suppliers.bill.emptyHint")}</EmptyState.Description>
                </EmptyState.Root>
              }
            />
            <DataTable.Pagination />
          </DataTable.Root>
        )}
      </QueryArea>
    </DetailPage.Panel>
  );
}
