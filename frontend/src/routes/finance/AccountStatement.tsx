import { useMemo, useState, type ReactNode } from "react";
import {
  Badge,
  Box,
  HStack,
  Heading,
  Link as ChakraLink,
  Spinner,
  Stack,
  StackSeparator,
  Table,
  Text,
} from "@chakra-ui/react";
import { useTranslation } from "react-i18next";
import { Link as RouterLink } from "react-router-dom";

import DateRangeFilter from "../../components/DateRangeFilter";
import EnumSelect from "../../components/EnumSelect";
import Pagination from "../../components/Pagination";
import TableScroll, { TABLE_MAX_H_NESTED } from "../../components/TableScroll";
import { type AccountEntry, EntryKind, type FinancialAccountRef } from "../../gen/finance_iface/v1/finance_pb";
import { resolveRange, type DateRange } from "../../lib/dateRange";
import { ENTRY_KINDS, entryKindKey } from "../../lib/finance";
import { formatUnix } from "../../lib/format";
import { usePageState } from "../../lib/pagination";
import { useAccountEntriesQuery } from "../../queries/finance";
import { useAccountRefs } from "../../queries/refs";
import { BalanceText, SignedAmount } from "./financeBits";

const KIND_FILTER = [EntryKind.UNSPECIFIED, ...ENTRY_KINDS] as const;

// One account's statement (mutasi): every entry, newest first, with the
// balance right after it. Filtered by when the money moved (DateRangeFilter,
// the last 30 days by default — a rolling window, so the 1st of the month is
// not an empty page) and by kind, server-paginated. Each row says where the
// money came from or went: the sale (→ its order page), the restock order (→
// its PO page), the other side of a transfer (→ that account), plus the note.
export default function AccountStatement({ accountId }: { accountId: string }) {
  const { t } = useTranslation();
  const [range, setRange] = useState<DateRange>(() => resolveRange("30d"));
  const [kind, setKind] = useState<EntryKind>(EntryKind.UNSPECIFIED);
  // New identity per language: EnumSelect memoizes its labels on `items`.
  const kindItems = useMemo(() => [...KIND_FILTER], [t]);
  const { page, setPage, pageSize, setPageSize } = usePageState(
    `${accountId}|${range.fromUnix}|${range.toUnix}|${kind}`,
  );
  const kinds = useMemo(() => (kind === EntryKind.UNSPECIFIED ? [] : [kind]), [kind]);
  const entriesQ = useAccountEntriesQuery(accountId, {
    kinds,
    fromUnix: range.fromUnix,
    toUnix: range.toUnix,
    page,
    pageSize,
  });
  const counterIds = useMemo(
    () => entriesQ.rows.map((e) => e.counterAccountId).filter(Boolean),
    [entriesQ.rows],
  );
  const refs = useAccountRefs(counterIds);

  return (
    <Box>
      <HStack justify="space-between" mb={3} wrap="wrap" gap={2}>
        <Heading size="sm">{t("finance.statement.title")}</Heading>
        <HStack gap={2} wrap="wrap">
          <DateRangeFilter value={range} onChange={setRange} />
          <EnumSelect
            size="sm"
            width="200px"
            ariaLabel={t("finance.statement.kind")}
            value={String(kind)}
            onChange={(v) => setKind(Number(v) as EntryKind)}
            items={kindItems}
            itemToString={(k) =>
              k === EntryKind.UNSPECIFIED ? t("finance.statement.allKinds") : t(`finance.kinds.${entryKindKey(k)}`)
            }
            itemToValue={(k) => String(k)}
          />
        </HStack>
      </HStack>

      {entriesQ.isLoading ? (
        <Box p={6} textAlign="center">
          <Spinner />
        </Box>
      ) : (
        <>
          <Box hideBelow="md">
            <TableScroll maxH={TABLE_MAX_H_NESTED}>
              <Table.Root size="sm" stickyHeader>
                <Table.Header bg="bg.muted">
                  <Table.Row>
                    <Table.ColumnHeader>{t("finance.statement.date")}</Table.ColumnHeader>
                    <Table.ColumnHeader>{t("finance.statement.kind")}</Table.ColumnHeader>
                    <Table.ColumnHeader>{t("finance.statement.description")}</Table.ColumnHeader>
                    <Table.ColumnHeader textAlign="end">{t("finance.fields.amount")}</Table.ColumnHeader>
                    <Table.ColumnHeader textAlign="end">{t("finance.statement.balanceAfter")}</Table.ColumnHeader>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {entriesQ.rows.map((e) => (
                    <Table.Row key={e.id}>
                      <Table.Cell color="fg.muted">{formatUnix(e.occurredAt)}</Table.Cell>
                      <Table.Cell>
                        <KindBadge kind={e.kind} />
                      </Table.Cell>
                      <Table.Cell whiteSpace="normal" minW="240px">
                        <EntryDescription entry={e} refs={refs} />
                      </Table.Cell>
                      <Table.Cell textAlign="end">
                        <SignedAmount amount={e.amount} />
                      </Table.Cell>
                      <Table.Cell textAlign="end">
                        <BalanceText amount={e.balanceAfter} />
                      </Table.Cell>
                    </Table.Row>
                  ))}
                  {entriesQ.rows.length === 0 && (
                    <Table.Row>
                      <Table.Cell colSpan={5}>
                        <Text color="fg.muted" textAlign="center" py={4}>
                          {t("finance.statement.empty")}
                        </Text>
                      </Table.Cell>
                    </Table.Row>
                  )}
                </Table.Body>
              </Table.Root>
            </TableScroll>
          </Box>
          {/* A phone gets one row per entry: what and when on the left, the
              movement and the balance after it on the right. */}
          <Stack hideFrom="md" gap={0} separator={<StackSeparator />}>
            {entriesQ.rows.map((e) => (
              <HStack key={e.id} align="start" gap={3} py={2}>
                <Stack gap={1} flex="1" minW={0}>
                  <HStack gap={2}>
                    <KindBadge kind={e.kind} />
                    <Text fontSize="xs" color="fg.muted">
                      {formatUnix(e.occurredAt)}
                    </Text>
                  </HStack>
                  <Box fontSize="sm">
                    <EntryDescription entry={e} refs={refs} />
                  </Box>
                </Stack>
                <Stack gap={0} align="end" flexShrink={0}>
                  <SignedAmount amount={e.amount} fontSize="sm" />
                  <BalanceText amount={e.balanceAfter} fontSize="xs" />
                </Stack>
              </HStack>
            ))}
            {entriesQ.rows.length === 0 && (
              <Text color="fg.muted" textAlign="center" py={4}>
                {t("finance.statement.empty")}
              </Text>
            )}
          </Stack>
        </>
      )}

      <Pagination
        page={page}
        pageSize={pageSize}
        total={entriesQ.total}
        loading={entriesQ.isPlaceholderData}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
      />
    </Box>
  );
}

const KIND_PALETTE: Partial<Record<EntryKind, string>> = {
  [EntryKind.SALE]: "green",
  [EntryKind.SALE_REFUND]: "orange",
  [EntryKind.SUPPLIER_PAYMENT]: "purple",
  [EntryKind.TRANSFER]: "blue",
  [EntryKind.CAPITAL]: "teal",
  [EntryKind.ADJUSTMENT]: "yellow",
  [EntryKind.INCOME]: "green",
  [EntryKind.EXPENSE]: "red",
  [EntryKind.TRANSFER_FEE]: "red",
};

function KindBadge({ kind }: { kind: EntryKind }) {
  const { t } = useTranslation();
  return (
    <Badge size="sm" colorPalette={KIND_PALETTE[kind] ?? "gray"}>
      {t(`finance.kinds.${entryKindKey(kind)}`)}
    </Badge>
  );
}

// What the entry was: the document it came from (a link), the other side of a
// transfer, and the note. Codes (INV-…, PO-…) are document numbers, not names.
function EntryDescription({ entry, refs }: { entry: AccountEntry; refs: Map<string, FinancialAccountRef> }) {
  const { t } = useTranslation();
  let lead: ReactNode = null;
  if ((entry.kind === EntryKind.SALE || entry.kind === EntryKind.SALE_REFUND) && entry.saleId) {
    lead = (
      <>
        {t(entry.kind === EntryKind.SALE ? "finance.statement.saleRef" : "finance.statement.refundRef")}{" "}
        <DocLink to={`/orders/${entry.saleId}`}>{entry.saleNo || "—"}</DocLink>
      </>
    );
  } else if (entry.kind === EntryKind.SUPPLIER_PAYMENT && entry.purchaseOrderId) {
    lead = (
      <>
        {t("finance.statement.poRef")} <DocLink to={`/purchasing/${entry.purchaseOrderId}`}>{entry.poNo || "—"}</DocLink>
      </>
    );
  } else if (entry.kind === EntryKind.TRANSFER && entry.counterAccountId) {
    const name = refs.get(entry.counterAccountId)?.name ?? "—";
    lead = (
      <>
        {t(entry.amount < 0n ? "finance.statement.transferTo" : "finance.statement.transferFrom")}{" "}
        <DocLink to={`/finance/accounts/${entry.counterAccountId}`} mono={false}>
          {name}
        </DocLink>
      </>
    );
  }
  if (!lead && !entry.note) return <Text color="fg.muted">—</Text>;
  return (
    <Stack gap={0}>
      {lead && <Text>{lead}</Text>}
      {entry.note && (
        <Text fontSize="xs" color="fg.muted">
          {entry.note}
        </Text>
      )}
    </Stack>
  );
}

/** A link to the document an entry came from; codes are mono, names are not. */
function DocLink({ to, mono = true, children }: { to: string; mono?: boolean; children: ReactNode }) {
  return (
    <ChakraLink asChild colorPalette="blue" fontFamily={mono ? "mono" : undefined}>
      <RouterLink to={to}>{children}</RouterLink>
    </ChakraLink>
  );
}
