import { Box, Button, chakra, Flex, Stack, Table, Text, useBreakpointValue } from "@chakra-ui/react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import type { PurchaseOrder, PurchaseOrderItem } from "@gen/purchasing_iface/v1/order_pb";
import type { PurchaseReceipt } from "@gen/purchasing_iface/v1/receipt_pb";
import type { PurchaseReturn } from "@gen/purchasing_iface/v1/return_pb";
import type { SupplierPayment } from "@gen/purchasing_iface/v1/payment_pb";

import { describeError } from "../../../lib/errors";
import { lateDays, owedOf, statusKey } from "../model/status";
import { todayIso } from "../model/period";
import { useAccountNames, useMakerNames, useUserNames } from "../queries";
import { dayText, K, money, num, unixDay, useLang } from "../words";

const tone = (it: PurchaseOrderItem) => (it.receivedQty >= it.orderedQty ? "green.fg" : it.receivedQty > 0 ? "orange.fg" : undefined);
const edge = (it: PurchaseOrderItem) => (it.receivedQty >= it.orderedQty ? "green.solid" : it.receivedQty > 0 ? "orange.solid" : "transparent");

// inUnit is a base-unit amount in the line's unit ("3 box").
function inUnit(base: number, it: PurchaseOrderItem, lang: ReturnType<typeof useLang>) {
  const f = Number(it.unitFactor) || 1;
  return `${num(base / f, lang)} ${it.unitName}`.trim();
}

// packPrice is the price of one of the line's unit (pack_cost_price; older
// orders only carry the per-base cost).
const packPrice = (it: PurchaseOrderItem) => (it.packCostPrice > 0n ? it.packCostPrice : it.unitCostPrice * (it.unitFactor || 1n));

function discountText(it: PurchaseOrderItem, lang: ReturnType<typeof useLang>, each: string) {
  if (it.discountValue === 0n) return "";
  const v = it.discountType === "PERCENT" ? `${num(Number(it.discountValue) / 100, lang)}%` : money(it.discountValue, lang);
  return it.discountPerItem ? `−${v} ${each}` : `−${v}`;
}

// LinesCard is the order's products: the pabrik each comes from, what was
// ordered, what came in (green in full, amber in part), the price per unit,
// the line's discount and its total. On phones each line is a row with a
// green or amber edge.
export function LinesCard({ o }: { o: PurchaseOrder }) {
  const { t } = useTranslation();
  const lang = useLang();
  const phone = useBreakpointValue({ base: true, md: false }, { ssr: false }) ?? false;
  const makers = useMakerNames(o.items.map((it) => it.manufacturerId)).data;
  const maker = (it: PurchaseOrderItem) => (it.manufacturerId ? (makers?.get(it.manufacturerId)?.name ?? "…") : "");
  const each = t(`${K}line.each`);
  if (phone) {
    return (
      <Box data-testid="po-lines">
        {o.items.map((it) => (
          <Flex key={it.id} justify="space-between" gap="3" py="2.5" pl="3" borderLeftWidth="3px" borderColor={edge(it)} mb="2">
            <Box minW="0">
              <Text fontWeight="semibold">{it.productName}</Text>
              <Text textStyle="xs" color="ink.muted">
                @ {money(packPrice(it), lang)} / {it.unitName} {discountText(it, lang, each)}
              </Text>
              {maker(it) && (
                <Text textStyle="xs" color="ink.muted">
                  {t(`${K}line.maker`)}: {maker(it)}
                </Text>
              )}
            </Box>
            <Box textAlign="end" flexShrink={0}>
              <Text textStyle="sm" color={tone(it)}>
                {t(`${K}line.of`, { got: num(Number(it.receivedQty) / (Number(it.unitFactor) || 1), lang), count: inUnit(it.orderedQty, it, lang) })}
              </Text>
              <Text textStyle="xs" color="ink.muted" fontVariantNumeric="tabular-nums">
                {money(it.subtotal, lang)}
              </Text>
            </Box>
          </Flex>
        ))}
      </Box>
    );
  }
  return (
    <Table.Root size="sm" data-testid="po-lines">
      <Table.Header>
        <Table.Row>
          <Table.ColumnHeader>{t("purchasing.item")}</Table.ColumnHeader>
          <Table.ColumnHeader textAlign="end">{t("purchasing.ordered")}</Table.ColumnHeader>
          <Table.ColumnHeader textAlign="end">{t("purchasing.received")}</Table.ColumnHeader>
          <Table.ColumnHeader textAlign="end">{t(`${K}line.price`)}</Table.ColumnHeader>
          <Table.ColumnHeader textAlign="end">{t("purchasing.lineTotal")}</Table.ColumnHeader>
        </Table.Row>
      </Table.Header>
      <Table.Body>
        {o.items.map((it) => (
          <Table.Row key={it.id}>
            <Table.Cell>
              <Text>{it.productName}</Text>
              <Text textStyle="xs" color="ink.muted">
                {[it.productSku, maker(it)].filter(Boolean).join(" · ")}
              </Text>
            </Table.Cell>
            <Table.Cell textAlign="end" whiteSpace="nowrap">
              {inUnit(it.orderedQty, it, lang)}
            </Table.Cell>
            <Table.Cell textAlign="end" whiteSpace="nowrap">
              <chakra.span color={tone(it)} fontWeight={it.receivedQty > 0 ? "semibold" : "normal"}>
                {it.receivedQty > 0 ? inUnit(it.receivedQty, it, lang) : "0"}
              </chakra.span>
            </Table.Cell>
            <Table.Cell textAlign="end" fontVariantNumeric="tabular-nums" whiteSpace="nowrap">
              {money(packPrice(it), lang)}
              {it.discountValue > 0n && (
                <Text textStyle="xs" color="green.fg">
                  {discountText(it, lang, each)}
                </Text>
              )}
            </Table.Cell>
            <Table.Cell textAlign="end" fontVariantNumeric="tabular-nums" fontWeight="semibold" whiteSpace="nowrap">
              {money(it.subtotal, lang)}
            </Table.Cell>
          </Table.Row>
        ))}
      </Table.Body>
    </Table.Root>
  );
}

function row(label: string, value: ReactNode, o: { strong?: boolean; color?: string; testId?: string } = {}) {
  return (
    <Flex justify="space-between" align="baseline" gap="3" data-testid={o.testId}>
      <Text textStyle={o.strong ? "md" : "xs"} fontWeight={o.strong ? "bold" : "normal"} color={o.strong ? "ink" : "ink.muted"}>
        {label}
      </Text>
      <Text textStyle={o.strong ? "md" : "sm"} fontWeight={o.strong || o.color ? "bold" : "normal"} color={o.color} fontVariantNumeric="tabular-nums" textAlign="end">
        {value}
      </Text>
    </Flex>
  );
}

// TotalsCard is "Total & bayar": the lines' subtotal, the cart discount, PPN,
// the total, what was paid and returned, what is owed now (or the supplier's
// credit) and the due day: red with how late once passed with money owed.
export function TotalsCard({ o }: { o: PurchaseOrder }) {
  const { t } = useTranslation();
  const lang = useLang();
  const late = lateDays(o, todayIso());
  const owed = owedOf(o);
  const voided = statusKey(o.status) === "voided";
  return (
    <Stack gap="2.5" data-testid="po-totals">
      {row(t("purchasing.subtotal"), money(o.subtotal, lang))}
      {o.cartDiscount > 0n && row(t("purchasing.cartDiscount"), `−${money(o.cartDiscount, lang)}`)}
      {o.ppnEnabled && row(t(`${K}ppnOf`, { rate: o.ppnRate }), money(o.ppnAmount, lang))}
      <Flex borderTopWidth="2px" borderColor="ink" pt="2" direction="column">
        {row(t("purchasing.total"), money(o.orderedTotal, lang), { strong: true })}
      </Flex>
      {row(t("purchasing.paid"), money(o.paidAmount, lang))}
      {o.returnedAmount > 0n && row(t("purchasing.return.returned"), money(o.returnedAmount, lang))}
      {owed > 0n && !voided && row(t(`${K}owed`), money(owed, lang), { testId: "po-owed", color: late > 0 ? "red.fg" : undefined })}
      {o.outstanding < 0n && row(t("purchasing.return.credit"), money(-o.outstanding, lang), { color: "green.fg" })}
      {!voided &&
        owed > 0n &&
        row(
          t("purchasing.dueAt"),
          o.dueAt ? (late > 0 ? t(`${K}dueLate`, { date: dayText(o.dueAt, lang), n: late }) : dayText(o.dueAt, lang)) : t(`${K}dueNone`),
          { color: late > 0 ? "red.fg" : undefined, testId: "po-due" },
        )}
    </Stack>
  );
}

// ReceiptsCard is "Penerimaan": each delivery with its day, who took it in,
// the invoice and how many products. A delivery recorded by mistake can be
// cancelled while its stock is untouched ("Batalkan"); otherwise the reason
// it cannot shows. A cancelled one is struck through with its reason.
export function ReceiptsCard({ receipts, onCancel }: { receipts: readonly PurchaseReceipt[]; onCancel?(r: PurchaseReceipt): void }) {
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
    <Stack gap="3" data-testid="po-receipts">
      {receipts.map((r) => {
        const voided = r.voidedAt > 0n;
        return (
          <Box key={r.id} opacity={voided ? 0.7 : 1}>
            <Flex justify="space-between" align="baseline" gap="3" wrap="wrap">
              <Text textStyle="sm" fontFamily="mono" textDecoration={voided ? "line-through" : undefined}>
                {r.receiptNo}
              </Text>
              <Text textStyle="xs" color="ink.muted">
                {t(`${K}receiptWho`, { date: dayText(r.receivedAt, lang), who: users?.get(r.receivedBy) ?? "—" })}
              </Text>
            </Flex>
            <Text textStyle="sm">
              {t(`${K}receiptLine`, { n: r.items.length, invoice: r.invoiceNo || "—" })}
            </Text>
            {voided ? (
              <Text textStyle="xs" color="red.fg">
                {t("purchasing.cancel.voided")}: {r.voidReason}
                {r.replacedByNo && ` → ${r.replacedByNo}`}
              </Text>
            ) : r.cancellable && onCancel ? (
              <Button size="xs" variant="ghost" color="red.fg" px="0" onClick={() => onCancel(r)} data-testid={`cancel-receipt-${r.receiptNo}`}>
                {t("purchasing.cancel.action")}
              </Button>
            ) : r.cancelBlockedReason ? (
              <Text textStyle="xs" color="ink.muted">
                {describeError(new Error(r.cancelBlockedReason))}
              </Text>
            ) : null}
          </Box>
        );
      })}
    </Stack>
  );
}

// ReturnsCard is "Retur": goods sent back, with their value (it came off what
// is owed).
export function ReturnsCard({ returns }: { returns: readonly PurchaseReturn[] }) {
  const lang = useLang();
  return (
    <Stack gap="2.5" data-testid="po-returns">
      {returns.map((r) => (
        <Box key={r.id}>
          <Flex justify="space-between" align="baseline" gap="3">
            <Text textStyle="sm" fontFamily="mono">
              {r.returnNo}
            </Text>
            <Text textStyle="sm" fontWeight="semibold" fontVariantNumeric="tabular-nums">
              {money(r.refundAmount, lang)}
            </Text>
          </Flex>
          <Text textStyle="xs" color="ink.muted">
            {dayText(r.returnedAt, lang)} · {r.reason}
          </Text>
        </Box>
      ))}
    </Stack>
  );
}

// PaymentsCard is "Pembayaran": what was paid, when and from which Kas & bank
// account ("di luar akun" when none).
export function PaymentsCard({ payments }: { payments: readonly SupplierPayment[] }) {
  const { t } = useTranslation();
  const lang = useLang();
  const accounts = useAccountNames(payments.map((p) => p.accountId)).data;
  if (payments.length === 0) {
    return (
      <Text textStyle="sm" color="ink.muted">
        {t("purchasing.noPayments")}
      </Text>
    );
  }
  return (
    <Stack gap="2.5" data-testid="po-payments">
      {payments.map((p) => (
        <Flex key={p.id} justify="space-between" align="baseline" gap="3">
          <Box minW="0">
            <Text textStyle="sm">{unixDay(p.paidAt || p.createdAt, lang)}</Text>
            <Text textStyle="xs" color="ink.muted" truncate>
              {p.accountId ? (accounts?.get(p.accountId) ?? "…") : t("purchasing.pay.outside")}
              {p.note && ` · ${p.note}`}
            </Text>
          </Box>
          <Text textStyle="sm" fontWeight="semibold" fontVariantNumeric="tabular-nums" flexShrink={0}>
            {money(p.amount, lang)}
          </Text>
        </Flex>
      ))}
    </Stack>
  );
}
