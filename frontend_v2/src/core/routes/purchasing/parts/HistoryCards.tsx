import { Box, Button, Flex, Link, Stack, Text } from "@chakra-ui/react";
import { useTranslation } from "react-i18next";
import { Link as RouterLink } from "react-router";

import type { PurchaseOrder } from "@gen/purchasing_iface/v1/order_pb";
import type { PurchaseReceipt } from "@gen/purchasing_iface/v1/receipt_pb";
import type { PurchaseReturn } from "@gen/purchasing_iface/v1/return_pb";
import type { SupplierPayment } from "@gen/purchasing_iface/v1/payment_pb";

import { describeError } from "../../../lib/errors";
import { deliveryLines, type DocLine, returnLines } from "../model/doc";
import { useAccountNames, useUserNames } from "../queries";
import { dayText, K, money, num, unixDay, useLang } from "../words";
import { statusText as returnStatus } from "../../supplierReturns/words";

// The order page's history cards (right column; one column on phones):
// Penerimaan, Retur and Pembayaran, each entry with its own lines.

// DocLines is what a delivery brought in or a return sent back: each product
// with its quantity in the unit it came in, under it the batch and expiry.
function DocLines({ lines, testId }: { lines: readonly DocLine[]; testId: string }) {
  const { t } = useTranslation();
  const lang = useLang();
  return (
    <Stack gap="1.5" mt="2" pl="2.5" borderLeftWidth="2px" borderColor="border" data-testid={testId}>
      {lines.map((l) => (
        <Box key={l.key} data-testid="doc-line">
          <Flex justify="space-between" align="baseline" gap="3">
            <Text textStyle="sm" truncate minW="0">
              {l.name}
            </Text>
            <Text textStyle="sm" fontWeight="semibold" whiteSpace="nowrap" fontVariantNumeric="tabular-nums">
              {num(l.qty, lang)} {l.unit}
            </Text>
          </Flex>
          <Text textStyle="xs" color="ink.muted">
            {[
              l.batch ? t(`${K}doc.batch`, { batch: l.batch }) : t(`${K}doc.noBatch`),
              l.expiry ? t(`${K}doc.expiry`, { date: dayText(l.expiry, lang) }) : t(`${K}doc.noExpiry`),
            ].join(" · ")}
          </Text>
        </Box>
      ))}
    </Stack>
  );
}

// ReceiptsCard is "Penerimaan": each delivery with its day, who took it in,
// the supplier's invoice (faktur), its note, and what came in: product,
// quantity, batch and expiry. A delivery recorded by mistake can be cancelled
// while its stock is untouched ("Batalkan"); otherwise the reason it cannot
// shows. A cancelled one is struck through with its reason.
export function ReceiptsCard({ o, receipts, onCancel }: { o: PurchaseOrder; receipts: readonly PurchaseReceipt[]; onCancel?(r: PurchaseReceipt): void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const users = useUserNames(receipts.map((r) => r.receivedBy)).data;
  if (receipts.length === 0) {
    return (
      <Text textStyle="sm" color="ink.muted">
        {t("purchasing.noReceipts")}
      </Text>
    );
  }
  return (
    <Stack gap="4" data-testid="po-receipts">
      {receipts.map((r) => {
        const voided = r.voidedAt > 0n;
        return (
          <Box key={r.id} opacity={voided ? 0.7 : 1} data-testid={`receipt-${r.receiptNo}`}>
            <Flex justify="space-between" align="baseline" gap="3" wrap="wrap">
              <Text textStyle="sm" fontFamily="mono" textDecoration={voided ? "line-through" : undefined}>
                {r.receiptNo}
              </Text>
              <Text textStyle="xs" color="ink.muted">
                {t(`${K}receiptWho`, { date: dayText(r.receivedAt, lang), who: users?.get(r.receivedBy) ?? "—" })}
              </Text>
            </Flex>
            <Text textStyle="sm">{t(`${K}receiptInvoice`, { invoice: r.invoiceNo || "—" })}</Text>
            {r.note && (
              <Text textStyle="xs" color="ink.muted">
                {t(`${K}doc.note`, { note: r.note })}
              </Text>
            )}
            <DocLines lines={deliveryLines(o.items, r.items)} testId={`receipt-lines-${r.receiptNo}`} />
            {voided ? (
              <Text textStyle="xs" color="red.fg" mt="1">
                {t("purchasing.cancel.voided")}: {r.voidReason}
                {r.replacedByNo && ` → ${r.replacedByNo}`}
              </Text>
            ) : r.cancellable && onCancel ? (
              <Button size="xs" variant="ghost" color="red.fg" px="0" onClick={() => onCancel(r)} data-testid={`cancel-receipt-${r.receiptNo}`}>
                {t("purchasing.cancel.action")}
              </Button>
            ) : r.cancelBlockedReason ? (
              <Text textStyle="xs" color="ink.muted" mt="1">
                {describeError(new Error(r.cancelBlockedReason))}
              </Text>
            ) : null}
          </Box>
        );
      })}
    </Stack>
  );
}

// ReturnsCard is "Retur": goods sent back, with their day, who sent them, the
// reason, the value (it came off what is owed) and what went back: product,
// quantity, and the lot's batch and expiry.
export function ReturnsCard({ o, receipts, returns }: { o: PurchaseOrder; receipts: readonly PurchaseReceipt[]; returns: readonly PurchaseReturn[] }) {
  const { t } = useTranslation();
  const lang = useLang();
  const users = useUserNames(returns.map((r) => r.returnedBy)).data;
  const lots = receipts.flatMap((r) => r.items);
  return (
    <Stack gap="4" data-testid="po-returns">
      {returns.map((r) => (
        <Box key={r.id} data-testid={`return-${r.returnNo}`}>
          <Flex justify="space-between" align="baseline" gap="3">
            <Link asChild textStyle="sm" fontFamily="mono" color="brand.fg">
              <RouterLink to={`/supplier-returns/${r.id}`}>
                {r.returnNo}
              </RouterLink>
            </Link>
            <Text
              textStyle="sm"
              fontWeight="semibold"
              fontVariantNumeric="tabular-nums"
            >
              {money(r.refundAmount, lang)}
            </Text>
          </Flex>
          <Text textStyle="xs" color="ink.muted">
            {t(`${K}receiptWho`, {
              date: dayText(r.returnedAt, lang),
              who: users?.get(r.returnedBy) ?? "—",
            })}{" "}
            · {r.reason || returnStatus(t, r).label}
          </Text>
          {r.note && (
            <Text textStyle="xs" color="ink.muted">
              {t(`${K}doc.note`, { note: r.note })}
            </Text>
          )}
          <DocLines lines={returnLines(o.items, lots, r.items)} testId={`return-lines-${r.returnNo}`} />
        </Box>
      ))}
    </Stack>
  );
}

// PaymentsCard is "Pembayaran": what was paid, when, from which Kas & bank
// account ("Di luar akun" when none) and who recorded it, with its note. Money
// paid before the payment history was kept shows as one line without detail.
export function PaymentsCard({ o, payments }: { o: PurchaseOrder; payments: readonly SupplierPayment[] }) {
  const { t } = useTranslation();
  const lang = useLang();
  const accounts = useAccountNames(payments.map((p) => p.accountId)).data;
  const users = useUserNames(payments.map((p) => p.userId)).data;
  const legacy = o.paidAmount - payments.reduce((s, p) => s + p.amount, 0n);
  if (payments.length === 0 && legacy <= 0n) {
    return (
      <Text textStyle="sm" color="ink.muted">
        {t("purchasing.noPayments")}
      </Text>
    );
  }
  return (
    <Stack gap="3" data-testid="po-payments">
      {legacy > 0n && (
        <Text textStyle="xs" color="ink.muted">
          {t("purchasing.paymentHistory.legacy", { amount: money(legacy, lang) })}
        </Text>
      )}
      {payments.map((p) => (
        <Box key={p.id} data-testid="po-payment">
          <Flex justify="space-between" align="baseline" gap="3">
            <Text textStyle="sm">{unixDay(p.paidAt || p.createdAt, lang)}</Text>
            <Text textStyle="sm" fontWeight="semibold" fontVariantNumeric="tabular-nums" flexShrink={0}>
              {money(p.amount, lang)}
            </Text>
          </Flex>
          <Text textStyle="xs" color="ink.muted">
            {p.accountId ? (accounts?.get(p.accountId) ?? "…") : t("purchasing.paymentHistory.outside")}
            {" · "}
            {t(`${K}doc.by`, { who: users?.get(p.userId) ?? "—" })}
          </Text>
          {p.note && (
            <Text textStyle="xs" color="ink.muted">
              {p.note}
            </Text>
          )}
        </Box>
      ))}
    </Stack>
  );
}
