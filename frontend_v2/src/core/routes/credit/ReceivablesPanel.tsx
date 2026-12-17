import { Box, Button, chakra, Flex, Heading, Stack } from "@chakra-ui/react";
import { type Column, DataTable, DetailPage, EmptyState, type Lang, SanSkeleton, type Status, StatusBadge, SummaryTiles } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";
import { HandCoinsIcon, WalletIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Customer } from "@gen/customer_iface/v1/customer_pb";
import type { Sale } from "@gen/pos_iface/v1/sale_pb";

import { QueryArea } from "../../app/QueryArea";
import { todayYmd } from "../cashBank/time";
import { dayText, money, PAGE_SIZE, unixDay, useLang } from "../suppliers/format";
import { Pager } from "../suppliers/parts/Pager";
import { agingRows, paymentStatusView, type PaymentTone, ymdOfIso } from "./model";
import { useCustomerOpenSales, useCustomerReceivables } from "./queries";
import { ReceivePaymentDialog } from "./ReceivePaymentDialog";

const E = "v2.credit.";
const BADGE: Record<PaymentTone, Status> = { good: "passed", warning: "warning", danger: "failed" };

// PaymentStatusBadge: Lunas / Belum lunas / Lewat tempo with the days, for a
// completed sale (nothing for any other). Reused by F5's Pesanan screens.
export function PaymentStatusBadge({ sale, t }: { sale: Pick<Sale, "paymentStatus" | "dueDate">; t: TFunction }) {
  const v = paymentStatusView(sale.paymentStatus, sale.dueDate, todayYmd());
  if (!v) return null;
  return <StatusBadge status={BADGE[v.tone]} size="sm" label={t(`${E}status.${v.key}`)} />;
}

type OpenColumn = "sale" | "date" | "due" | "total" | "paid" | "owed" | "status" | "actions";

function openColumns(t: TFunction, lang: Lang, onReceive: (s: Sale) => void): Column<Sale, OpenColumn>[] {
  const today = todayYmd();
  const amount = (v: bigint, strong = false) => (
    <chakra.span whiteSpace="nowrap" fontVariantNumeric="tabular-nums" fontWeight={strong ? "semibold" : undefined}>
      {money(v, lang)}
    </chakra.span>
  );
  const dueCell = (s: Sale) => {
    const due = ymdOfIso(s.dueDate);
    const v = paymentStatusView(s.paymentStatus, s.dueDate, today);
    if (!due) return <chakra.span color="ink.muted">—</chakra.span>;
    const late = v?.key === "overdue";
    return (
      <Stack as="span" gap="0">
        <chakra.span color={late ? "red.fg" : "ink"} fontWeight={late ? "bold" : "normal"} whiteSpace="nowrap">
          {dayText(due, lang)}
        </chakra.span>
        <chakra.span textStyle="xs" color={late ? "red.fg" : "ink.muted"}>
          {late
            ? t(`${E}status.late`, { count: v!.days })
            : v && v.days === 0
              ? t(`${E}status.dueToday`)
              : t(`${E}status.dueIn`, { count: v?.days ?? 0 })}
        </chakra.span>
      </Stack>
    );
  };
  return [
    {
      key: "sale",
      header: t(`${E}col.sale`),
      cell: (s) => (
        <chakra.span fontFamily="mono" textStyle="sm">
          {s.saleNo}
        </chakra.span>
      ),
      sortable: false,
      card: "title",
    },
    { key: "date", header: t(`${E}col.date`), cell: (s) => dayText(unixDay(s.completedAt), lang), sortable: false, card: "hidden" },
    { key: "due", header: t(`${E}col.due`), cell: dueCell, sortable: false },
    { key: "total", header: t(`${E}col.total`), cell: (s) => amount(s.total), numeric: true, sortable: false, card: "hidden" },
    { key: "paid", header: t(`${E}col.paid`), cell: (s) => amount(s.settledAmount), numeric: true, sortable: false, card: "hidden" },
    { key: "owed", header: t(`${E}col.owed`), cell: (s) => amount(s.outstanding, true), numeric: true, sortable: false },
    { key: "status", header: t(`${E}col.status`), cell: (s) => <PaymentStatusBadge sale={s} t={t} />, sortable: false, card: "badge" },
    {
      key: "actions",
      header: "",
      cell: (s) => (
        <Button
          size="xs"
          variant="outline"
          onClick={(e) => {
            e.stopPropagation();
            onReceive(s);
          }}
        >
          <WalletIcon />
          {t(`${E}receive.button`)}
        </Button>
      ),
      sortable: false,
      width: "11rem",
      card: "badge",
    },
  ];
}

// ReceivablesPanel is the customer page's Piutang tab (OWNER + PHARMACIST):
// what the customer still owes, the overdue part and the oldest due date,
// the aging, then the open credit sales, each with "Terima pembayaran".
export function ReceivablesPanel({ c }: { c: Customer }) {
  const { t } = useTranslation();
  const lang = useLang();
  const [page, setPage] = useState(0);
  const [paying, setPaying] = useState<Sale | null>(null);
  const [open, setOpen] = useState(false);
  const summaryQ = useCustomerReceivables(c.id, true);
  const salesQ = useCustomerOpenSales(c.id, page, true);
  const columns = useMemo(
    () =>
      openColumns(t, lang, (s) => {
        setPaying(s);
        setOpen(true);
      }),
    [t, lang],
  );
  const sum = summaryQ.data;
  const oldest = ymdOfIso(sum?.customers[0]?.oldestDueDate ?? "");
  const loading = summaryQ.isPending;

  return (
    <DetailPage.Panel value="receivables">
      <SummaryTiles.Root mb="4">
        <SummaryTiles.Tile
          loading={loading}
          label={t(`${E}tile.owed`)}
          value={money(sum?.outstanding ?? 0n, lang)}
          context={t(`${E}tile.owedContext`, { count: Number(sum?.saleCount ?? 0n) })}
          tone={(sum?.overdue ?? 0n) > 0n ? "danger" : (sum?.outstanding ?? 0n) > 0n ? "warning" : undefined}
        />
        <SummaryTiles.Tile
          loading={loading}
          label={t(`${E}tile.overdue`)}
          value={money(sum?.overdue ?? 0n, lang)}
          context={t(`${E}tile.overdueContext`)}
          tone={(sum?.overdue ?? 0n) > 0n ? "danger" : undefined}
        />
        <SummaryTiles.Tile
          loading={loading}
          label={t(`${E}tile.oldestDue`)}
          value={oldest ? dayText(oldest, lang) : t(`${E}tile.none`)}
        />
      </SummaryTiles.Root>

      {sum && sum.outstanding > 0n && (
        <Box mb="4">
          <Heading as="h3" textStyle="sm" fontWeight="semibold" mb="2">
            {t(`${E}aging.title`)}
          </Heading>
          <Stack gap="2" role="list" aria-label={t(`${E}aging.title`)}>
            {agingRows(sum.aging).map((r) => (
              <Flex key={r.id} role="listitem" align="center" gap="3" textStyle="sm">
                <chakra.span w="24" flexShrink={0} color="ink.muted">
                  {t(`${E}aging.${r.key}`, r.vars)}
                </chakra.span>
                <Box flex="1" h="2" bg="bg.muted" borderRadius="full" overflow="hidden" minW="8">
                  <Box h="full" w={`${Math.round(r.share * 100)}%`} bg={r.key === "range" && r.vars.to <= 30 ? "orange.solid" : "red.solid"} />
                </Box>
                <chakra.span w="32" textAlign="end" fontVariantNumeric="tabular-nums" whiteSpace="nowrap">
                  {money(r.amount, lang)}
                </chakra.span>
                <chakra.span w="24" textAlign="end" color="ink.muted" hideBelow="sm">
                  {t(`${E}aging.sales`, { count: r.count })}
                </chakra.span>
              </Flex>
            ))}
          </Stack>
        </Box>
      )}

      <QueryArea query={salesQ} skeleton={<SanSkeleton shape="block" h="40" />}>
        {(data) => (
          <>
            <DataTable.Root<Sale, OpenColumn>
              rows={data.rows}
              columns={columns}
              rowKey={(s) => s.id}
              pageSize={PAGE_SIZE}
              label={t(`${E}tab.label`, { name: c.name })}
              size="sm"
            >
              <DataTable.Table
                empty={
                  <EmptyState.Root size="sm">
                    <EmptyState.Indicator>
                      <HandCoinsIcon />
                    </EmptyState.Indicator>
                    <EmptyState.Title>{t(`${E}empty`)}</EmptyState.Title>
                    <EmptyState.Description>{t(`${E}emptyHint`)}</EmptyState.Description>
                  </EmptyState.Root>
                }
              />
            </DataTable.Root>
            <Pager page={page} pageSize={PAGE_SIZE} total={data.total} onPageChange={setPage} />
          </>
        )}
      </QueryArea>
      <ReceivePaymentDialog open={open} onOpenChange={({ open }) => setOpen(open)} sale={paying} />
    </DetailPage.Panel>
  );
}
