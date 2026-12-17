import { chakra, useBreakpointValue } from "@chakra-ui/react";
import { type Column, DataTable, DetailPage, EmptyState, FactList, type Lang, type Status, StatusBadge, SummaryTiles } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";
import { FileTextIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Customer } from "@gen/customer_iface/v1/customer_pb";
import type { Prescription } from "@gen/prescription_iface/v1/prescription_pb";

import { QueryArea } from "../../../app/QueryArea";
import { dayText, isoDay, PAGE_SIZE, unixDay, useLang } from "../../suppliers/format";
import { Pager } from "../../suppliers/parts/Pager";
import { TableSkeleton } from "../../suppliers/parts/Skeletons";
import { useCustomerPrescriptions } from "../queries";

export interface SummaryPanelProps {
  c: Customer;
  // rx: the prescription counts, pharmacy mode only.
  rx?: { active?: number; total?: number; loading: boolean };
}

// SummaryPanel is the first tab: in a pharmacy, tiles with the customer's
// active and total prescriptions; then the plain facts. Justmart keeps no
// sales per customer (no customer filter on ListSales), so the kit's spending
// and last-purchase tiles are not shown.
export function SummaryPanel({ c, rx }: SummaryPanelProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const none = "—";
  return (
    <DetailPage.Panel value="summary">
      {rx && (
        <SummaryTiles.Root mb="4">
          <SummaryTiles.Tile
            loading={rx.loading}
            label={t("v2.customers.tile.rxActive")}
            value={String(rx.active ?? 0)}
            context={t("v2.customers.tile.rxActiveContext")}
            tone={(rx.active ?? 0) > 0 ? "warning" : undefined}
          />
          <SummaryTiles.Tile
            loading={rx.loading}
            label={t("v2.customers.tile.rxTotal")}
            value={String(rx.total ?? 0)}
            context={t("v2.customers.tile.rxTotalContext")}
          />
        </SummaryTiles.Root>
      )}
      <FactList
        align="start"
        items={[
          { id: "phone", label: t("customers.phone"), value: c.phone || none },
          { id: "address", label: t("customers.address"), value: c.address || none },
          { id: "notes", label: t("customers.notes"), value: c.notes ? <chakra.span whiteSpace="pre-wrap">{c.notes}</chakra.span> : none },
          { id: "added", label: t("v2.customers.fact.added"), value: dayText(unixDay(c.createdAt), lang) },
        ]}
      />
    </DetailPage.Panel>
  );
}

const RX: Record<string, { key: string; badge: Status }> = {
  ACTIVE: { key: "active", badge: "info" },
  DISPENSED: { key: "dispensed", badge: "passed" },
  EXPIRED: { key: "expired", badge: "warning" },
  VOIDED: { key: "voided", badge: "skipped" },
};

type RxColumn = "no" | "date" | "doctor" | "items" | "until" | "status";

// rxColumns: the number, the day it was written, the doctor, its lines, how
// long it is valid and its state. The server pages the tab: no sorting.
function rxColumns(t: TFunction, lang: Lang, phone: boolean): Column<Prescription, RxColumn>[] {
  return [
    {
      key: "no",
      header: t("prescriptions.rxNo"),
      cell: (p) => (
        <chakra.span fontFamily="mono" textStyle="sm" color="ink">
          {p.rxNo}
        </chakra.span>
      ),
      sortable: false,
      card: "title",
    },
    { key: "date", header: t("prescriptions.issuedAt"), cell: (p) => dayText(isoDay(p.issuedAt), lang), sortable: false },
    { key: "doctor", header: t("prescriptions.issuerName"), cell: (p) => p.issuerName || "—", sortable: false },
    { key: "items", header: t("prescriptions.items"), cell: (p) => p.items.length, numeric: true, sortable: false, card: phone ? "hidden" : undefined },
    { key: "until", header: t("prescriptions.expiresAt"), cell: (p) => dayText(isoDay(p.expiresAt), lang), sortable: false },
    {
      key: "status",
      header: t("prescriptions.filterStatus"),
      cell: (p) => {
        const s = RX[p.status];
        return s ? <StatusBadge status={s.badge} size="sm" label={t(`prescriptions.states.${s.key}`)} /> : p.status;
      },
      sortable: false,
      card: "badge",
    },
  ];
}

// PrescriptionsPanel is the Prescriptions tab (pharmacy mode only): the
// customer's prescriptions, newest first, paged by the server.
export function PrescriptionsPanel({ c }: { c: Customer }) {
  const { t } = useTranslation();
  const lang = useLang();
  const phone = useBreakpointValue({ base: true, md: false }, { ssr: false }) ?? false;
  const [page, setPage] = useState(0);
  const q = useCustomerPrescriptions(c.id, page, true);
  const columns = useMemo(() => rxColumns(t, lang, phone), [t, lang, phone]);
  return (
    <DetailPage.Panel value="prescriptions">
      <QueryArea query={q} refreshing={q.isPlaceholderData} skeleton={<TableSkeleton picture={false} rows={3} />}>
        {(data) => (
          <>
            <DataTable.Root<Prescription, RxColumn>
              rows={data.rows}
              columns={columns}
              rowKey={(p) => p.id}
              pageSize={PAGE_SIZE}
              label={t("v2.customers.rx.label", { name: c.name })}
              size="sm"
            >
              <DataTable.Table
                empty={
                  <EmptyState.Root size="sm">
                    <EmptyState.Indicator>
                      <FileTextIcon />
                    </EmptyState.Indicator>
                    <EmptyState.Title>{t("v2.customers.rx.empty")}</EmptyState.Title>
                    <EmptyState.Description>{t("v2.customers.rx.emptyHint")}</EmptyState.Description>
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
