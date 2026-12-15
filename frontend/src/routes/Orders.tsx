import {
  Badge,
  Box,
  HStack,
  Input,
  SimpleGrid,
  Spinner,
  Stack,
  Table,
  Tabs,
  Text,
} from "@chakra-ui/react";
import { Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";

import CashierFilterSelect from "../components/CashierFilterSelect";
import DateRangeFilter from "../components/DateRangeFilter";
import ExportButton from "../components/ExportButton";
import PageHeader from "../components/PageHeader";
import Pagination from "../components/Pagination";
import SummaryTile from "../components/SummaryTile";
import TableScroll from "../components/TableScroll";
import { Role } from "../gen/auth_iface/v1/policy_pb";
import { SalePaymentStatus, SaleStatus, type Sale, type SaleItem } from "../gen/pos_iface/v1/sale_pb";
import { useAuth } from "../lib/auth";
import { downloadCsv } from "../lib/csv";
import { PAYMENT_STATUS_PALETTE, paymentStatusKey, showsPaymentBadge } from "./orders/creditStatus";
import { resolveRange, type DateRange } from "../lib/dateRange";
import { formatCount, formatMoney, formatUnix } from "../lib/format";
import { usePageState } from "../lib/pagination";
import { resolveUserMap, useUserRefs } from "../queries/refs";
import { fetchSalesForExport, useListSalesQuery, useSalesSummaryQuery } from "../queries/sales";

const PAYMENT_KEY: Record<number, string> = {
  0: "unspecified",
  1: "cash",
  2: "nonCash",
};

const STATUS_BADGE: Record<number, string> = {
  [SaleStatus.UNSPECIFIED]: "gray",
  [SaleStatus.DRAFT]: "gray",
  [SaleStatus.COMPLETED]: "green",
  [SaleStatus.VOIDED]: "red",
  [SaleStatus.REFUNDED]: "orange",
};

function statusKey(s: SaleStatus): string {
  switch (s) {
    case SaleStatus.DRAFT:
      return "draft";
    case SaleStatus.COMPLETED:
      return "completed";
    case SaleStatus.VOIDED:
      return "voided";
    case SaleStatus.REFUNDED:
      return "refunded";
    default:
      return "unspecified";
  }
}

// The "Belum lunas" tab: credit sales with money still owed (overdue ones
// included). Not a SaleStatus, so it has its own tab value.
const OWED_TAB = "owed";

export default function Orders() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user } = useAuth();
  // OWNER/PHARMACIST see all orders and may filter to one cashier; CASHIER/
  // APOTEKER are self-scoped server-side (no picker, "Created by" is redundant).
  const isManager = user?.role === Role.OWNER || user?.role === Role.PHARMACIST;

  const [searchInput, setSearchInput] = useState("");
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>(String(SaleStatus.COMPLETED));
  const [range, setRange] = useState<DateRange>(() => resolveRange("30d"));
  // Cashier-scope filter (managers only). Empty = all cashiers.
  const [cashierFilter, setCashierFilter] = useState("");

  // Debounce the search box (250ms) into the query that drives the request.
  useEffect(() => {
    const h = setTimeout(() => setQuery(searchInput.trim()), 250);
    return () => clearTimeout(h);
  }, [searchInput]);

  const owedTab = statusFilter === OWED_TAB;
  const status = owedTab ? SaleStatus.UNSPECIFIED : (Number(statusFilter) as SaleStatus);
  const paymentStatus = owedTab ? SalePaymentStatus.UNPAID : SalePaymentStatus.UNSPECIFIED;
  const fromUnix = BigInt(range.fromUnix);
  const toUnix = BigInt(range.toUnix);

  const { page, setPage, pageSize, setPageSize } = usePageState(
    `${query}|${statusFilter}|${range.fromUnix}|${range.toUnix}|${cashierFilter}`,
  );

  // List is server-paginated (one page of rows). The summary is a SEPARATE
  // server-side aggregate over ALL matching rows — same filters, no page bound.
  // cashierUserId is honored only for managers; cashiers are self-scoped server-side.
  const salesQ = useListSalesQuery({
    query,
    status,
    paymentStatus,
    fromUnix,
    toUnix,
    cashierUserId: cashierFilter,
    limit: pageSize,
    offset: page * pageSize,
  });
  const summaryQ = useSalesSummaryQuery({ query, status, paymentStatus, fromUnix, toUnix, cashierUserId: cashierFilter });
  const summary = summaryQ.data;
  // Derived, not a fourth server field: it's exactly revenue/sales over the same
  // filtered set, so computing it here can't disagree with the two cells beside
  // it. Same derivation as the Dashboard's avg-basket tile, which links here.
  const avgBasket =
    summary && summary.saleCount > 0n ? summary.revenue / summary.saleCount : 0n;

  // Resolve cashier names for the "Created by" column. Sale rows already carry
  // cashier_user_id; the metric RPC pattern keeps names off the wire and the
  // frontend looks them up via the shared Resolve<Domain>(ids) hook.
  const cashierIds = useMemo(
    () => salesQ.rows.map((s) => s.cashierUserId).filter(Boolean),
    [salesQ.rows],
  );
  const userRefs = useUserRefs(cashierIds);
  const createdByLabel = (cashierId: string) =>
    userRefs.get(cashierId)?.name || userRefs.get(cashierId)?.email || "—";

  // A credit sale reads "Tempo"; a sale paid at the till its payment source.
  const paymentLabel = (s: Sale) =>
    s.isCredit ? t("credit.tempo") : t(`orders.payments.${PAYMENT_KEY[s.paymentSource] ?? "unspecified"}`);

  const onExport = async () => {
    const rows = await fetchSalesForExport({ query, status, paymentStatus, fromUnix, toUnix, cashierUserId: cashierFilter });
    // Bulk-resolve cashier names for the export's rows (mirrors how the
    // page table resolves them, but imperative since this isn't a hook).
    const users = await resolveUserMap(rows.map((s) => s.cashierUserId).filter(Boolean));
    downloadCsv(
      `order-history-${new Date().toISOString().slice(0, 10)}.csv`,
      rows.map((s) => ({
        saleNo: s.saleNo || s.id.slice(0, 8),
        date: formatUnix(s.createdAt),
        createdBy: users.get(s.cashierUserId)?.name || users.get(s.cashierUserId)?.email || "",
        customer: s.customerName || "",
        items: s.items
          .map(
            (it) =>
              `${it.productName || it.productId.slice(0, 8)} ×${it.qty}${it.unitName ? " " + it.unitName : ""}`,
          )
          .join("; "),
        payment: paymentLabel(s),
        total: Number(s.total),
        status: t(`orders.states.${statusKey(s.status)}`),
      })),
      [
        { key: "saleNo", header: t("orders.saleNo") },
        { key: "date", header: t("orders.date") },
        { key: "createdBy", header: t("orders.createdBy") },
        { key: "customer", header: t("orders.customer") },
        { key: "items", header: t("orders.items") },
        { key: "payment", header: t("orders.payment") },
        { key: "total", header: t("orders.total") },
        { key: "status", header: t("orders.status") },
      ],
    );
  };

  return (
    <Box>
      <PageHeader title={t("orders.title")} description={t("orders.description")} />

      {/* Summary over all matching orders (server-side aggregate), above the
          tabs and in the same 4-up grid the catalog list uses, so both summary
          rows sit in the same place and read alike. */}
      <SimpleGrid mb={4} columns={{ base: 1, sm: 2, lg: 4 }} gap={3}>
        <SummaryTile
          label={t("orders.summary.sales")}
          value={formatCount(summary?.saleCount ?? 0n)}
        />
        <SummaryTile
          label={t("orders.summary.itemsSold")}
          value={formatCount(summary?.itemsSold ?? 0n)}
        />
        <SummaryTile
          label={t("orders.summary.revenue")}
          value={formatMoney(summary?.revenue ?? 0n)}
        />
        <SummaryTile
          label={t("orders.summary.avgBasket")}
          value={formatMoney(avgBasket)}
        />
      </SimpleGrid>

      {/* Status filter as tabs (state-driven; one route). */}
      <Tabs.Root
        value={statusFilter}
        onValueChange={(d) => setStatusFilter(d.value)}
        variant="line"
        mb={4}
      >
        <Tabs.List>
          <Tabs.Trigger value={String(SaleStatus.UNSPECIFIED)}>{t("orders.statusAll")}</Tabs.Trigger>
          <Tabs.Trigger value={String(SaleStatus.COMPLETED)}>{t("orders.states.completed")}</Tabs.Trigger>
          <Tabs.Trigger value={OWED_TAB}>{t("credit.status.unpaid")}</Tabs.Trigger>
          <Tabs.Trigger value={String(SaleStatus.REFUNDED)}>{t("orders.states.refunded")}</Tabs.Trigger>
          <Tabs.Trigger value={String(SaleStatus.VOIDED)}>{t("orders.states.voided")}</Tabs.Trigger>
        </Tabs.List>
      </Tabs.Root>

      {/* Search + always-visible date range. */}
      <HStack mb={4} gap={3} wrap="wrap">
        <Box position="relative">
          <Box position="absolute" left={2} top="50%" transform="translateY(-50%)" color="fg.muted">
            <Search size={14} />
          </Box>
          <Input
            size="sm"
            pl={7}
            width="280px"
            placeholder={t("orders.searchPlaceholder")}
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
          />
        </Box>
        <DateRangeFilter value={range} onChange={setRange} />
        {isManager && (
          <CashierFilterSelect value={cashierFilter} onChange={setCashierFilter} />
        )}
        <ExportButton onExport={onExport} />
      </HStack>


      {salesQ.isLoading ? (
        <Box p={8} textAlign="center">
          <Spinner />
        </Box>
      ) : (
        <TableScroll>
          <Table.Root size="sm" stickyHeader>
            <Table.Header bg="bg.muted">
              <Table.Row>
                <Table.ColumnHeader>{t("orders.saleNo")}</Table.ColumnHeader>
                <Table.ColumnHeader>{t("orders.date")}</Table.ColumnHeader>
                {isManager && <Table.ColumnHeader>{t("orders.createdBy")}</Table.ColumnHeader>}
                <Table.ColumnHeader>{t("orders.customer")}</Table.ColumnHeader>
                <Table.ColumnHeader>{t("orders.items")}</Table.ColumnHeader>
                <Table.ColumnHeader>{t("orders.payment")}</Table.ColumnHeader>
                <Table.ColumnHeader textAlign="end">{t("orders.total")}</Table.ColumnHeader>
                <Table.ColumnHeader>{t("orders.status")}</Table.ColumnHeader>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {salesQ.rows.map((s) => (
                <Table.Row
                  key={s.id}
                  cursor="pointer"
                  _hover={{ bg: "bg.muted" }}
                  onClick={() => navigate(`/orders/${s.id}`)}
                >
                  <Table.Cell fontFamily="mono">{s.saleNo || s.id.slice(0, 8)}</Table.Cell>
                  <Table.Cell>{formatUnix(s.createdAt)}</Table.Cell>
                  {isManager && <Table.Cell>{createdByLabel(s.cashierUserId)}</Table.Cell>}
                  <Table.Cell>{s.customerName || "—"}</Table.Cell>
                  <Table.Cell>
                    <ItemsSummary items={s.items} moreLabel={t("orders.itemsMore")} />
                  </Table.Cell>
                  <Table.Cell>
                    <HStack gap={1} wrap="wrap">
                      <Text>{paymentLabel(s)}</Text>
                      {showsPaymentBadge(s) && (
                        <Badge colorPalette={PAYMENT_STATUS_PALETTE[s.paymentStatus] ?? "gray"} size="sm">
                          {t(`credit.status.${paymentStatusKey(s.paymentStatus)}`)}
                        </Badge>
                      )}
                    </HStack>
                  </Table.Cell>
                  <Table.Cell textAlign="end" fontFamily="mono">{formatMoney(s.total)}</Table.Cell>
                  <Table.Cell>
                    <Badge colorPalette={STATUS_BADGE[s.status] ?? "gray"}>
                      {t(`orders.states.${statusKey(s.status)}`)}
                    </Badge>
                  </Table.Cell>
                </Table.Row>
              ))}
              {salesQ.rows.length === 0 && (
                <Table.Row>
                  <Table.Cell colSpan={isManager ? 8 : 7}>
                    <Text color="fg.muted" textAlign="center" py={4}>
                      {t("common.noResults")}
                    </Text>
                  </Table.Cell>
                </Table.Row>
              )}
            </Table.Body>
          </Table.Root>
        </TableScroll>
      )}

      <Box mt={3}>
        <Pagination
          page={page}
          pageSize={pageSize}
          total={salesQ.total} loading={salesQ.isPlaceholderData}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
        />
      </Box>
    </Box>
  );
}

function ItemsSummary({ items, moreLabel }: { items: SaleItem[]; moreLabel: string }) {
  if (items.length === 0) return <Text color="fg.muted">—</Text>;
  const shown = items.slice(0, 3);
  const extra = items.length - shown.length;
  return (
    <Stack gap={0}>
      {shown.map((it) => (
        <Text key={it.id} fontSize="xs">
          {(it.productName || it.productId.slice(0, 8)) +
            " ×" +
            it.qty +
            (it.unitName ? " " + it.unitName : "")}
        </Text>
      ))}
      {extra > 0 && (
        <Text fontSize="xs" color="fg.muted">
          {moreLabel.replace("{{count}}", String(extra))}
        </Text>
      )}
    </Stack>
  );
}
