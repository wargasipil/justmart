import { Badge, Box, Button, Grid, HStack, Heading, Stack, Table, Text } from "@chakra-ui/react";
import { HandCoins } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { PaymentSource, SaleStatus, type Sale } from "../../gen/pos_iface/v1/sale_pb";
import { useAuth } from "../../lib/auth";
import { formatPeriod } from "../../lib/finance";
import { formatMoney, formatUnix } from "../../lib/format";
import { canSeeFinance } from "../../lib/roles";
import { useAccountRefs } from "../../queries/refs";
import { PAYMENT_STATUS_PALETTE, paymentStatusKey } from "./creditStatus";
import { ReceivePaymentDialog } from "./ReceivePaymentDialog";

// The "Tempo / piutang" block of a credit sale on the order page: due date,
// down payment, what was received and what is still owed, the payments, and
// "Terima pembayaran" while money is owed. Every role that can open the order
// can take a payment (a customer pays at the counter).
export function OrderCreditSection({ sale }: { sale: Sale }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const { user } = useAuth();
  // Account names resolve through Keuangan (Pemilik + Admin); the till roles
  // see how the money came in instead.
  const accountIds = canSeeFinance(user?.role) ? sale.payments.map((p) => p.accountId).filter(Boolean) : [];
  const accountRefs = useAccountRefs(accountIds);
  const outstanding = Number(sale.outstanding);
  const statusKey = paymentStatusKey(sale.paymentStatus);
  const refunded = sale.status === SaleStatus.REFUNDED;
  const total = Number(sale.total);
  const settled = Number(sale.settledAmount);

  return (
    <Box>
      <HStack justify="space-between" mb={3} wrap="wrap" gap={2}>
        <HStack gap={2}>
          <Heading size="sm">{t("credit.section")}</Heading>
          {statusKey && (
            <Badge colorPalette={PAYMENT_STATUS_PALETTE[sale.paymentStatus] ?? "gray"}>
              {t(`credit.status.${statusKey}`)}
            </Badge>
          )}
        </HStack>
        {outstanding > 0 && (
          <Button size="sm" colorPalette="blue" onClick={() => setOpen(true)}>
            <HandCoins size={14} />
            {t("credit.receive")}
          </Button>
        )}
      </HStack>
      <Stack gap={3}>
        <Grid templateColumns={{ base: "1fr 1fr", md: "repeat(4, 1fr)" }} gap={3}>
          <Tile label={t("credit.dueDate")} value={sale.dueDate ? formatPeriod(sale.dueDate) : "—"} />
          <Tile label={t("credit.downPayment")} value={formatMoney(Number(sale.downPayment))} mono />
          <Tile label={t("credit.received")} value={formatMoney(settled)} mono />
          <Tile label={t("credit.owed")} value={formatMoney(outstanding)} mono accent={outstanding > 0} />
        </Grid>
        {refunded && (
          <Text fontSize="sm" color="fg.muted">
            {t("credit.refundNote", { paid: formatMoney(settled), owed: formatMoney(Math.max(0, total - settled)) })}
          </Text>
        )}
        <Box overflowX="auto">
          <Table.Root size="sm" bg="bg.subtle" borderWidth="1px" borderRadius="lg">
            <Table.Header bg="bg.muted">
              <Table.Row>
                <Table.ColumnHeader>{t("credit.paidOn")}</Table.ColumnHeader>
                <Table.ColumnHeader>{t("credit.account")}</Table.ColumnHeader>
                <Table.ColumnHeader>{t("credit.note")}</Table.ColumnHeader>
                <Table.ColumnHeader textAlign="end">{t("credit.amount")}</Table.ColumnHeader>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {sale.payments.map((p) => (
                <Table.Row key={p.id}>
                  <Table.Cell>{formatUnix(p.paidAt)}</Table.Cell>
                  <Table.Cell>
                    {accountRefs.get(p.accountId)?.name ??
                      (p.paymentSource === PaymentSource.UNSPECIFIED
                        ? "—"
                        : t(p.paymentSource === PaymentSource.NON_CASH ? "pos.paymentNonCash" : "pos.paymentCash"))}
                  </Table.Cell>
                  <Table.Cell>{p.note || "—"}</Table.Cell>
                  <Table.Cell textAlign="end" fontFamily="mono">
                    {formatMoney(Number(p.amount))}
                  </Table.Cell>
                </Table.Row>
              ))}
              {sale.payments.length === 0 && (
                <Table.Row>
                  <Table.Cell colSpan={4}>
                    <Text color="fg.muted" textAlign="center" py={3}>
                      {t("credit.noPayments")}
                    </Text>
                  </Table.Cell>
                </Table.Row>
              )}
            </Table.Body>
          </Table.Root>
        </Box>
      </Stack>
      <ReceivePaymentDialog
        open={open}
        onClose={() => setOpen(false)}
        saleId={sale.id}
        outstanding={outstanding}
        completedAt={sale.completedAt}
      />
    </Box>
  );
}

function Tile({ label, value, mono, accent }: { label: string; value: string; mono?: boolean; accent?: boolean }) {
  return (
    <Box bg="bg.subtle" borderWidth="1px" borderColor={accent ? "orange.300" : "border"} borderRadius="lg" p={3}>
      <Text fontSize="xs" color="fg.muted" mb={1}>
        {label}
      </Text>
      <Text fontFamily={mono ? "mono" : undefined} fontWeight="semibold">
        {value}
      </Text>
    </Box>
  );
}
