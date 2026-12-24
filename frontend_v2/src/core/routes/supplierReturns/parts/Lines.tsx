import { Box, chakra, Flex, HStack, Stack, Table, Text } from "@chakra-ui/react";
import { DetailPage } from "@wargasipil/san-ui-kit";
import { CheckIcon } from "lucide-react";
import { Fragment } from "react";
import { useTranslation } from "react-i18next";

import { type PurchaseReturn, type PurchaseReturnItem, ReturnSettleKind } from "@gen/purchasing_iface/v1/return_pb";

import { trackSteps } from "../model";
import { dayMonth, isoText, K, money, num, useLang } from "../words";

// qtyText: a line's qty in the unit it was entered in ("2 box"), else base.
export function qtyText(it: Pick<PurchaseReturnItem, "qty" | "unitFactor" | "unitName">, fmt: (n: number) => string): string {
  const f = Number(it.unitFactor || 1n);
  if (f > 1 && it.qty % f === 0) return `${fmt(it.qty / f)} ${it.unitName}`;
  return `${fmt(it.qty)}${f === 1 && it.unitName ? ` ${it.unitName}` : ""}`;
}

const circle = {
  done: { bg: "green.subtle", color: "green.fg", borderColor: "green.subtle" },
  current: {
    bg: "brand.solid",
    color: "brand.contrast",
    borderColor: "brand.solid",
  },
  todo: { bg: "transparent", color: "ink.muted", borderColor: "border" },
} as const;

// ReturnTrack is the card on top of a return (S1): Disiapkan (day) ->
// Dikirim (day) -> Selesai n/m, like the restock order's track.
export function ReturnTrack({ r }: { r: PurchaseReturn }) {
  const { t } = useTranslation();
  const lang = useLang();
  const steps = trackSteps(r);
  const done = r.lineCount - r.openLineCount;
  const label = (key: string) => {
    if (key === "prepared") return r.createdAt ? t(`${K}doc.stepPrepared`, { date: dayMonth(r.createdAt, lang) }) : t(`${K}doc.stepPreparedPlain`);
    if (key === "sent") return r.sentAt ? t(`${K}doc.stepSent`, { date: dayMonth(r.sentAt, lang) }) : t(`${K}doc.stepSentPlain`);
    if (key === "cancelled")
      return t(`${K}doc.stepCancelled`, {
        date: dayMonth(r.cancelledAt, lang),
      });
    return t(`${K}doc.stepDone`, { done, all: r.lineCount });
  };
  return (
    <DetailPage.Card label={t(`${K}doc.track`)} py={{ base: "3", md: "3" }} mb="4" data-testid="return-track">
      <Flex as="ol" listStyleType="none" m="0" p="0" align={{ base: "flex-start", md: "center" }} gap={{ base: "1", md: "3" }}>
        {steps.map((s, i) => (
          <Fragment key={s.key}>
            {i > 0 && (
              <Box aria-hidden flex="1" minW="2" h="2px" mt={{ base: "3", md: "0" }} bg={steps[i - 1]!.state === "done" ? "green.muted" : "border"} />
            )}
            <chakra.li
              display="flex"
              flexDirection={{ base: "column", md: "row" }}
              alignItems="center"
              gap={{ base: "1", md: "2" }}
              flexShrink={0}
              maxW={{ base: "20", md: "none" }}
              aria-current={s.state === "current" ? "step" : undefined}
              data-state={s.state}
              data-testid={`rstep-${s.key}`}
            >
              <chakra.span
                display="inline-flex"
                alignItems="center"
                justifyContent="center"
                boxSize="6"
                rounded="full"
                borderWidth="1px"
                textStyle="xs"
                fontWeight="semibold"
                {...circle[s.state]}
              >
                {s.state === "done" ? <CheckIcon size={14} /> : i + 1}
              </chakra.span>
              <chakra.span
                textStyle={{ base: "xs", md: "sm" }}
                textAlign="center"
                color={s.state === "current" ? "brand.fg" : s.state === "done" ? "ink" : "ink.muted"}
                fontWeight={s.state === "current" ? "semibold" : "normal"}
              >
                {label(s.key)}
              </chakra.span>
            </chakra.li>
          </Fragment>
        ))}
      </Flex>
    </DetailPage.Card>
  );
}

function SettledCell({ it }: { it: PurchaseReturnItem }) {
  const { t } = useTranslation();
  const lang = useLang();
  if (it.settleKind === ReturnSettleKind.UNSPECIFIED) {
    return (
      <Text color="orange.fg" fontWeight="semibold">
        {t(`${K}doc.open`)}
      </Text>
    );
  }
  const main =
    it.settleKind === ReturnSettleKind.REPLACE
      ? it.replacementProductId && it.replacementProductId !== it.productId
        ? t(`${K}doc.replacedOther`, { product: it.replacementProductName })
        : t(`${K}doc.replaced`, {
            qty: qtyText({ ...it, qty: it.replacementQty }, (n) => num(n, lang)),
          })
      : t(`${K}doc.money`, { amount: money(it.settledAmount, lang) });
  return (
    <Stack gap="0" align={{ md: "flex-end" }}>
      <Text color="green.fg" fontWeight="semibold">
        {main}
      </Text>
      {it.lossAmount > 0n && (
        <Text textStyle="xs" color="orange.fg">
          {t(`${K}doc.loss`, { amount: money(it.lossAmount, lang) })}
        </Text>
      )}
    </Stack>
  );
}

// LinesCard: the return's goods (S1 left): desktop a table, phones cards.
export function LinesCard({ r }: { r: PurchaseReturn }) {
  const { t } = useTranslation();
  const lang = useLang();
  const reason = (it: PurchaseReturnItem) => (it.reasonCode ? t(`${K}reason.${it.reasonCode}`) : it.reason || "—");
  return (
    <>
      <Table.ScrollArea hideBelow="md">
        <Table.Root size="sm" data-testid="return-lines-table">
          <Table.Header>
            <Table.Row>
              <Table.ColumnHeader>{t(`${K}doc.colItem`)}</Table.ColumnHeader>
              <Table.ColumnHeader textAlign="end">{t(`${K}doc.colQty`)}</Table.ColumnHeader>
              <Table.ColumnHeader>{t(`${K}doc.colReason`)}</Table.ColumnHeader>
              <Table.ColumnHeader textAlign="end">{t(`${K}doc.colValue`)}</Table.ColumnHeader>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {r.items.map((it) => (
              <Table.Row key={it.id} data-testid="return-line">
                <Table.Cell>
                  <Text fontWeight="medium">{it.productName}</Text>
                  <Text textStyle="xs" color="ink.muted">
                    <chakra.span fontFamily="mono">{it.batchNumber || "—"}</chakra.span> · ED {isoText(it.expiryDate, lang)}
                  </Text>
                </Table.Cell>
                <Table.Cell textAlign="end" whiteSpace="nowrap">
                  {qtyText(it, (n) => num(n, lang))}
                </Table.Cell>
                <Table.Cell>
                  <Text>{reason(it)}</Text>
                  {it.note && (
                    <Text textStyle="xs" color="ink.muted">
                      {it.note}
                    </Text>
                  )}
                </Table.Cell>
                <Table.Cell textAlign="end" maxW="44" whiteSpace="normal">
                  <Text whiteSpace="nowrap">{money(it.valueAmount, lang)}</Text>
                  <Box textStyle="xs" whiteSpace="normal" overflowWrap="anywhere" data-testid="return-line-state">
                    <SettledCell it={it} />
                  </Box>
                </Table.Cell>
              </Table.Row>
            ))}
            <Table.Row>
              <Table.Cell colSpan={3} textAlign="end" color="ink.muted">
                {t(`${K}doc.totalValue`)}
              </Table.Cell>
              <Table.Cell textAlign="end" fontWeight="bold" whiteSpace="nowrap">
                {money(r.refundAmount, lang)}
              </Table.Cell>
            </Table.Row>
          </Table.Body>
        </Table.Root>
      </Table.ScrollArea>
      <Stack hideFrom="md" gap="2" data-testid="return-lines-cards">
        {r.items.map((it) => (
          <Box key={it.id} borderWidth="1px" borderColor="border" rounded="md" p="3">
            <HStack justify="space-between" align="start">
              <Text fontWeight="semibold">{it.productName}</Text>
              <SettledCell it={it} />
            </HStack>
            <Text textStyle="xs" color="ink.muted" fontFamily="mono">
              {it.batchNumber || "—"} · ED {isoText(it.expiryDate, lang)}
            </Text>
            <HStack justify="space-between" textStyle="sm">
              <Text color="ink.muted">
                {qtyText(it, (n) => num(n, lang))} · {reason(it)}
              </Text>
              <Text fontWeight="semibold">{money(it.valueAmount, lang)}</Text>
            </HStack>
          </Box>
        ))}
      </Stack>
    </>
  );
}

// SettlementCard: Penyelesaian (S1 right): the goods' value, what was
// replaced, money back, credit, bill cut, loss, and what is still open.
export function SettlementCard({ r }: { r: PurchaseReturn }) {
  const { t } = useTranslation();
  const lang = useLang();
  const row = (label: string, v: bigint, tone?: string, id?: string) => (
    <HStack justify="space-between" textStyle="sm" data-testid={id}>
      <Text color="ink.muted">{label}</Text>
      <Text color={tone} fontWeight={tone ? "semibold" : undefined}>
        {money(v, lang)}
      </Text>
    </HStack>
  );
  return (
    <Stack gap="2" data-testid="return-settlement">
      {row(t(`${K}doc.value`), r.refundAmount, undefined, "set-value")}
      {row(t(`${K}doc.settledReplace`), r.replacedAmount, r.replacedAmount > 0n ? "green.fg" : undefined, "set-replace")}
      {row(t(`${K}doc.settledRefund`), r.refundedAmount, undefined, "set-refund")}
      {row(t(`${K}doc.settledCredit`), r.creditAmount, undefined, "set-credit")}
      {row(t(`${K}doc.settledBill`), r.billAmount, undefined, "set-bill")}
      {r.lossAmount > 0n && row(t(`${K}doc.settledLoss`), r.lossAmount, "orange.fg", "set-loss")}
      <HStack justify="space-between" borderTopWidth="2px" borderColor="ink" pt="2" fontWeight="bold" data-testid="set-open">
        <Text>{t(`${K}doc.openLeft`)}</Text>
        <Text color={r.openAmount > 0n ? "orange.fg" : undefined}>{money(r.openAmount, lang)}</Text>
      </HStack>
    </Stack>
  );
}
