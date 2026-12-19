import { Badge, chakra, Stack, useBreakpointValue } from "@chakra-ui/react";
import { AppShell, type Column, DataTable, EmptyState, PageHeader, QuickFilter, SanSkeleton } from "@wargasipil/san-ui-kit";
import { VaultIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router";

import { ShiftStatus, type Shift } from "@gen/pos_iface/v1/shift_pb";

import { QueryArea } from "../../app/QueryArea";
import { ServerPager } from "../users/parts/ServerPager";
import { useLang } from "../suppliers/format";
import { reportHref } from "./parts/TillShift";
import { useShifts } from "./queries";
import { clock, day, K, money, signed } from "./words";

const PAGE_SIZE = 25;
type Col = "drawer" | "who" | "period" | "sales" | "expected" | "counted" | "difference" | "status";
type Chip = "all" | "open" | "closed";
const statusOf: Record<Chip, ShiftStatus> = { all: ShiftStatus.UNSPECIFIED, open: ShiftStatus.OPEN, closed: ShiftStatus.CLOSED };

// ShiftsPage is Shift kasir (/shifts, managers): every drawer opening and
// closing of the active warehouse, newest first, with what was expected,
// counted and the difference (red when short). A row opens its report.
export default function ShiftsPage() {
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const phone = useBreakpointValue({ base: true, md: false }, { ssr: false }) ?? false;
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number(params.get("page")) || 1);
  const chip = (["open", "closed"].includes(params.get("status") ?? "") ? params.get("status") : "all") as Chip;
  const q = useShifts({ status: statusOf[chip], page: page - 1, pageSize: PAGE_SIZE });
  const set = (k: string, v: string) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      if (!v || v === "all" || (k === "page" && v === "1")) next.delete(k);
      else next.set(k, v);
      if (k !== "page") next.delete("page");
      return next;
    });

  const period = (s: Shift) =>
    s.closedAt > 0n ? `${day(s.openedAt, lang)} ${clock(s.openedAt, lang)}–${clock(s.closedAt, lang)}` : `${day(s.openedAt, lang)} ${clock(s.openedAt, lang)}–`;
  const statusBadge = (s: Shift) =>
    s.status === ShiftStatus.OPEN ? <Badge colorPalette="blue">{t(`${K}report.open`)}</Badge> : <Badge colorPalette="green">{t(`${K}report.closed`)}</Badge>;
  const diffCell = (s: Shift) =>
    s.status === ShiftStatus.OPEN ? (
      "—"
    ) : (
      <chakra.span fontWeight="semibold" color={s.difference < 0n ? "red.fg" : s.difference > 0n ? "orange.fg" : undefined} whiteSpace="nowrap">
        {signed(s.difference, lang)}
      </chakra.span>
    );
  const columns: Column<Shift, Col>[] = phone
    ? [
        {
          key: "drawer",
          header: t(`${K}list.col.drawer`),
          cell: (s) => (
            <Stack gap="0">
              <chakra.span fontWeight="semibold">
                {s.drawerName} · {s.openedByName}
              </chakra.span>
              <chakra.span textStyle="xs" color="ink.muted">
                {period(s)} · {t(`${K}list.col.sales`)} {s.saleCount}
              </chakra.span>
            </Stack>
          ),
          card: "title",
          sortable: false,
        },
        { key: "difference", header: t(`${K}list.col.difference`), cell: diffCell, card: "badge", sortable: false },
        { key: "status", header: t(`${K}list.col.status`), cell: statusBadge, card: "badge", sortable: false },
      ]
    : [
        { key: "drawer", header: t(`${K}list.col.drawer`), cell: (s) => <chakra.span fontWeight="semibold">{s.drawerName}</chakra.span>, sortable: false },
        { key: "who", header: t(`${K}list.col.who`), cell: (s) => s.openedByName, sortable: false },
        { key: "period", header: t(`${K}list.col.period`), cell: (s) => <chakra.span whiteSpace="nowrap">{period(s)}</chakra.span>, sortable: false },
        { key: "sales", header: t(`${K}list.col.sales`), cell: (s) => s.saleCount, numeric: true, sortable: false },
        { key: "expected", header: t(`${K}list.col.expected`), cell: (s) => money(s.expectedCash, lang), numeric: true, sortable: false },
        { key: "counted", header: t(`${K}list.col.counted`), cell: (s) => (s.status === ShiftStatus.OPEN ? "—" : money(s.countedCash, lang)), numeric: true, sortable: false },
        { key: "difference", header: t(`${K}list.col.difference`), cell: diffCell, numeric: true, sortable: false },
        { key: "status", header: t(`${K}list.col.status`), cell: statusBadge, sortable: false },
      ];

  return (
    <AppShell.Page>
      <PageHeader.Root>
        <PageHeader.Title>{t(`${K}list.title`)}</PageHeader.Title>
        <PageHeader.Description>{t(`${K}list.description`)}</PageHeader.Description>
      </PageHeader.Root>
      <DataTable.Root<Shift, Col>
        rows={q.data?.rows ?? []}
        columns={columns}
        rowKey={(s) => s.id}
        pageSize={PAGE_SIZE}
        onRowClick={(s) => navigate(reportHref(s.id))}
        label={t(`${K}list.title`)}
      >
        <QuickFilter
          label={t(`${K}list.col.status`)}
          value={chip}
          onValueChange={({ value }: { value: string }) => set("status", value)}
          items={[
            { value: "all", label: t(`${K}list.all`) },
            { value: "open", label: t(`${K}list.openNow`) },
            { value: "closed", label: t(`${K}list.closed`) },
          ]}
        />
        <QueryArea
          query={q}
          refreshing={q.isPlaceholderData}
          skeleton={
            <Stack gap="3">
              {Array.from({ length: 6 }, (_, i) => (
                <SanSkeleton key={i} shape="line" h="10" />
              ))}
            </Stack>
          }
        >
          {() => (
            <DataTable.Table
              empty={
                <EmptyState.Root size="md">
                  <EmptyState.Indicator>
                    <VaultIcon />
                  </EmptyState.Indicator>
                  <EmptyState.Title>{t(`${K}list.empty`)}</EmptyState.Title>
                  <EmptyState.Description>{t(`${K}list.emptyText`)}</EmptyState.Description>
                </EmptyState.Root>
              }
            />
          )}
        </QueryArea>
      </DataTable.Root>
      <ServerPager page={page} pageSize={PAGE_SIZE} total={q.data?.total ?? 0} onPageChange={(p) => set("page", String(p))} />
    </AppShell.Page>
  );
}
