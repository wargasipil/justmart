import { useMemo } from "react";
import { Box, Heading, Link as ChakraLink, Stack, StackSeparator, Table, Text } from "@chakra-ui/react";
import { useTranslation } from "react-i18next";
import { Link as RouterLink } from "react-router-dom";

import Pagination from "../../components/Pagination";
import TableScroll, { TABLE_MAX_H_NESTED } from "../../components/TableScroll";
import type { PurchaseOrder } from "../../gen/purchasing_iface/v1/order_pb";
import type { SupplierPayment } from "../../gen/purchasing_iface/v1/payment_pb";
import { formatDate, formatMoney } from "../../lib/format";
import { usePageState } from "../../lib/pagination";
import { useSupplierPaymentsQuery } from "../../queries/purchasing";
import { useAccountRefs, useUserRefs } from "../../queries/refs";

// A restock order's payment history: when, how much, out of which Keuangan
// account (or "outside the accounts" — recorded, not booked), the note, and
// who entered it. Newest first, server-paginated.
//
// Unlike the receipts/returns sections it owns its query: nothing else on the
// page needs these rows. It renders NOTHING for an order that was never paid,
// and for an order paid before payment history existed (paid_amount > 0 but no
// rows) it says so instead of showing an empty table that contradicts the
// "Paid" figure above it.
export default function PurchaseOrderPayments({ po }: { po: PurchaseOrder }) {
  const { t } = useTranslation();
  const { page, setPage, pageSize, setPageSize } = usePageState(`payments:${po.id}`);
  const paymentsQ = useSupplierPaymentsQuery(po.id, { page, pageSize });
  const rows = paymentsQ.rows;
  const accountRefs = useAccountRefs(useMemo(() => rows.map((p) => p.accountId), [rows]));
  const userRefs = useUserRefs(useMemo(() => rows.map((p) => p.userId), [rows]));

  if (paymentsQ.isLoading || (rows.length === 0 && po.paidAmount === 0n)) return null;

  const account = (p: SupplierPayment) =>
    p.accountId ? (
      <ChakraLink asChild colorPalette="blue">
        <RouterLink to={`/finance/accounts/${p.accountId}`}>{accountRefs.get(p.accountId)?.name ?? "—"}</RouterLink>
      </ChakraLink>
    ) : (
      <Text as="span" color="fg.muted">
        {t("purchasing.paymentHistory.outside")}
      </Text>
    );
  const who = (p: SupplierPayment) => userRefs.get(p.userId)?.name || userRefs.get(p.userId)?.email || "—";
  const when = (p: SupplierPayment) => formatDate(Number(p.paidAt) * 1000);

  return (
    <Box bg="bg.subtle" borderWidth="1px" borderRadius="lg" p={4}>
      <Heading size="sm" mb={3}>
        {t("purchasing.paymentHistory.section")}
      </Heading>
      {rows.length === 0 ? (
        <Text fontSize="sm" color="fg.muted">
          {t("purchasing.paymentHistory.legacy", { amount: formatMoney(po.paidAmount) })}
        </Text>
      ) : (
        <>
          <Box hideBelow="md">
            <TableScroll framed={false} maxH={TABLE_MAX_H_NESTED}>
              <Table.Root size="sm" stickyHeader>
                <Table.Header bg="bg.muted">
                  <Table.Row>
                    <Table.ColumnHeader>{t("purchasing.paymentHistory.date")}</Table.ColumnHeader>
                    <Table.ColumnHeader textAlign="end">{t("purchasing.amount")}</Table.ColumnHeader>
                    <Table.ColumnHeader>{t("purchasing.paymentHistory.account")}</Table.ColumnHeader>
                    <Table.ColumnHeader>{t("purchasing.note")}</Table.ColumnHeader>
                    <Table.ColumnHeader>{t("purchasing.paymentHistory.by")}</Table.ColumnHeader>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {rows.map((p) => (
                    <Table.Row key={p.id}>
                      <Table.Cell>{when(p)}</Table.Cell>
                      <Table.Cell textAlign="end" fontFamily="mono">
                        {formatMoney(p.amount)}
                      </Table.Cell>
                      <Table.Cell>{account(p)}</Table.Cell>
                      <Table.Cell color="fg.muted" whiteSpace="normal">
                        {p.note || "—"}
                      </Table.Cell>
                      <Table.Cell>{who(p)}</Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table.Root>
            </TableScroll>
          </Box>
          <Stack hideFrom="md" gap={0} separator={<StackSeparator />}>
            {rows.map((p) => (
              <Stack key={p.id} gap={0.5} py={2}>
                <Text fontFamily="mono" fontWeight="medium">
                  {formatMoney(p.amount)}
                </Text>
                <Text fontSize="sm">{account(p)}</Text>
                <Text fontSize="xs" color="fg.muted">
                  {when(p)} · {who(p)}
                  {p.note ? ` · ${p.note}` : ""}
                </Text>
              </Stack>
            ))}
          </Stack>
          <Pagination
            page={page}
            pageSize={pageSize}
            total={paymentsQ.total}
            loading={paymentsQ.isPlaceholderData}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
          />
        </>
      )}
    </Box>
  );
}
