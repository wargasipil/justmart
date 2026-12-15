import { useMemo, useState } from "react";
import { Box, Heading, HStack, Spinner, Stack, Table, Text } from "@chakra-ui/react";
import { useTranslation } from "react-i18next";

import AccountSelect from "../../components/AccountSelect";
import DateRangeFilter from "../../components/DateRangeFilter";
import EnumSelect from "../../components/EnumSelect";
import ExportButton from "../../components/ExportButton";
import PageHeader from "../../components/PageHeader";
import TableScroll from "../../components/TableScroll";
import { type FinanceReportRow, ReportGranularity } from "../../gen/finance_iface/v1/finance_pb";
import { downloadCsv } from "../../lib/csv";
import { resolveRange, type DateRange } from "../../lib/dateRange";
import { formatPeriod } from "../../lib/finance";
import { useFinanceReportQuery } from "../../queries/finance";
import { useAccountRefs } from "../../queries/refs";
import { BalanceText, SignedAmount } from "./financeBits";

const GRANULARITIES = [ReportGranularity.DAY, ReportGranularity.MONTH] as const;

// The signed movement columns, in the order the table and the CSV print them.
// Every figure is signed (+ in, − out); opening + change = closing per row.
const MOVEMENTS = [
  ["openingEntries", "finance.report.columns.openingEntries"],
  ["sales", "finance.report.columns.sales"],
  ["receivables", "finance.report.columns.receivables"],
  ["saleRefunds", "finance.report.columns.saleRefunds"],
  ["supplierPayments", "finance.report.columns.supplierPayments"],
  ["transfers", "finance.report.columns.transfers"],
  ["capital", "finance.report.columns.capital"],
  ["adjustments", "finance.report.columns.adjustments"],
  ["fixedAssets", "finance.report.columns.fixedAssets"],
  ["taxPayments", "finance.report.columns.taxPayments"],
] as const satisfies readonly (readonly [keyof FinanceReportRow, string])[];

// Keuangan ▸ Laporan: money in and out per day or month over a range (≤ 366
// days, this month by default), for every account or one. Each period row runs
// opening → each kind of movement → change → closing; the totals row is the
// whole range; below it, where each account closed. Transfers net out to 0
// when both sides are in the report — they move money, they don't make it.
export default function FinanceReport() {
  const { t } = useTranslation();
  const [range, setRange] = useState<DateRange>(() => resolveRange("thisMonth"));
  const [granularity, setGranularity] = useState<ReportGranularity>(ReportGranularity.DAY);
  // New identity per language: EnumSelect memoizes its labels on `items`.
  const granularityItems = useMemo(() => [...GRANULARITIES], [t]);
  const [accountId, setAccountId] = useState("");
  const accountIds = useMemo(() => (accountId ? [accountId] : []), [accountId]);
  const reportQ = useFinanceReportQuery({
    fromUnix: range.fromUnix,
    toUnix: range.toUnix,
    granularity,
    accountIds,
  });
  const report = reportQ.data;
  const rows = report?.rows ?? [];
  const accountRows = report?.accounts ?? [];
  const refs = useAccountRefs(useMemo(() => accountRows.map((a) => a.accountId), [accountRows]));

  const onExport = async () => {
    const all = report?.total ? [...rows, report.total] : rows;
    downloadCsv<Record<string, string>>(
      `finance-report-${new Date().toISOString().slice(0, 10)}.csv`,
      all.map((r) => ({
        period: r.period ? r.period : t("finance.report.total"),
        opening: String(r.openingBalance),
        ...Object.fromEntries(MOVEMENTS.map(([k]) => [k, String(r[k])])),
        change: String(r.change),
        closing: String(r.closingBalance),
      })),
      [
        { key: "period", header: t("finance.report.columns.period"), text: true },
        { key: "opening", header: t("finance.report.columns.opening") },
        ...MOVEMENTS.map(([k, label]) => ({ key: k, header: t(label) })),
        { key: "change", header: t("finance.report.columns.change") },
        { key: "closing", header: t("finance.report.columns.closing") },
      ],
    );
  };

  return (
    <Box>
      <PageHeader
        title={t("finance.report.title")}
        description={t("finance.report.description")}
        actions={<ExportButton onExport={onExport} disabled={!report} />}
      />

      <Stack gap={4}>
        <HStack gap={2} wrap="wrap">
          <DateRangeFilter value={range} onChange={setRange} />
          <EnumSelect
            size="sm"
            width="160px"
            ariaLabel={t("finance.report.granularity")}
            value={String(granularity)}
            onChange={(v) => setGranularity(Number(v) as ReportGranularity)}
            items={granularityItems}
            itemToString={(g) => (g === ReportGranularity.MONTH ? t("finance.report.byMonth") : t("finance.report.byDay"))}
            itemToValue={(g) => String(g)}
          />
          <Box w={{ base: "full", sm: "260px" }}>
            <AccountSelect
              size="sm"
              value={accountId}
              onChange={setAccountId}
              placeholder={t("finance.report.allAccounts")}
              ariaLabel={t("finance.report.accountFilter")}
            />
          </Box>
        </HStack>

        {reportQ.isLoading ? (
          <Box p={8} textAlign="center">
            <Spinner />
          </Box>
        ) : (
          <>
            <TableScroll>
              <Table.Root size="sm" stickyHeader>
                <Table.Header bg="bg.muted">
                  <Table.Row>
                    <Table.ColumnHeader>{t("finance.report.columns.period")}</Table.ColumnHeader>
                    <Table.ColumnHeader textAlign="end">{t("finance.report.columns.opening")}</Table.ColumnHeader>
                    {MOVEMENTS.map(([k, label]) => (
                      <Table.ColumnHeader key={k} textAlign="end">
                        {t(label)}
                      </Table.ColumnHeader>
                    ))}
                    <Table.ColumnHeader textAlign="end">{t("finance.report.columns.change")}</Table.ColumnHeader>
                    <Table.ColumnHeader textAlign="end">{t("finance.report.columns.closing")}</Table.ColumnHeader>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {rows.map((r) => (
                    <ReportRow key={r.period} row={r} label={formatPeriod(r.period)} />
                  ))}
                  {rows.length === 0 && (
                    <Table.Row>
                      <Table.Cell colSpan={MOVEMENTS.length + 4}>
                        <Text color="fg.muted" textAlign="center" py={4}>
                          {t("finance.report.empty")}
                        </Text>
                      </Table.Cell>
                    </Table.Row>
                  )}
                </Table.Body>
                {report?.total && rows.length > 0 && (
                  <Table.Footer>
                    <ReportRow row={report.total} label={t("finance.report.total")} bold />
                  </Table.Footer>
                )}
              </Table.Root>
            </TableScroll>

            <Box>
              <Heading size="sm" mb={3}>
                {t("finance.report.perAccount")}
              </Heading>
              <TableScroll>
                <Table.Root size="sm" stickyHeader>
                  <Table.Header bg="bg.muted">
                    <Table.Row>
                      <Table.ColumnHeader>{t("finance.report.columns.account")}</Table.ColumnHeader>
                      <Table.ColumnHeader textAlign="end">{t("finance.report.columns.opening")}</Table.ColumnHeader>
                      <Table.ColumnHeader textAlign="end">{t("finance.report.columns.change")}</Table.ColumnHeader>
                      <Table.ColumnHeader textAlign="end">{t("finance.report.columns.closing")}</Table.ColumnHeader>
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {accountRows.map((a) => (
                      <Table.Row key={a.accountId}>
                        <Table.Cell>{refs.get(a.accountId)?.name ?? "—"}</Table.Cell>
                        <Table.Cell textAlign="end">
                          <BalanceText amount={a.openingBalance} />
                        </Table.Cell>
                        <Table.Cell textAlign="end">
                          <SignedAmount amount={a.change} />
                        </Table.Cell>
                        <Table.Cell textAlign="end">
                          <BalanceText amount={a.closingBalance} fontWeight="semibold" />
                        </Table.Cell>
                      </Table.Row>
                    ))}
                    {accountRows.length === 0 && (
                      <Table.Row>
                        <Table.Cell colSpan={4}>
                          <Text color="fg.muted" textAlign="center" py={4}>
                            {t("finance.report.noAccounts")}
                          </Text>
                        </Table.Cell>
                      </Table.Row>
                    )}
                  </Table.Body>
                </Table.Root>
              </TableScroll>
            </Box>
          </>
        )}
      </Stack>
    </Box>
  );
}

function ReportRow({ row, label, bold }: { row: FinanceReportRow; label: string; bold?: boolean }) {
  const weight = bold ? "semibold" : undefined;
  return (
    <Table.Row bg={bold ? "bg.muted" : undefined}>
      <Table.Cell fontWeight={weight}>{label}</Table.Cell>
      <Table.Cell textAlign="end">
        <BalanceText amount={row.openingBalance} fontWeight={weight} />
      </Table.Cell>
      {MOVEMENTS.map(([k]) => (
        <Table.Cell key={k} textAlign="end">
          {row[k] === 0n ? (
            <Text as="span" color="fg.muted">
              —
            </Text>
          ) : (
            <SignedAmount amount={row[k]} fontWeight={weight} />
          )}
        </Table.Cell>
      ))}
      <Table.Cell textAlign="end">
        <SignedAmount amount={row.change} fontWeight={weight} />
      </Table.Cell>
      <Table.Cell textAlign="end">
        <BalanceText amount={row.closingBalance} fontWeight="semibold" />
      </Table.Cell>
    </Table.Row>
  );
}
