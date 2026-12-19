import { Badge, Box, Button, Flex, IconButton, Menu, Portal, SimpleGrid, Stack, Text } from "@chakra-ui/react";
import { EmptyState } from "@wargasipil/san-ui-kit";
import { ArrowLeftRightIcon, BanknoteIcon, EllipsisIcon, MergeIcon, PlusIcon, PrinterIcon, SplitIcon, UtensilsCrossedIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { Sale } from "@gen/pos_iface/v1/sale_pb";
import type { DiningTable } from "@gen/pos_iface/v1/table_pb";

import { money } from "../../../../core/routes/pos/words";
import { useLang } from "../../../../core/routes/suppliers/format";
import { billOwed, lineStatus, minutesOpen } from "../model";
import { MT } from "../queries";

export type BillAction = "add" | "move" | "merge" | "split" | "print" | "pay" | "guests" | "close" | "unsplit" | "askBill";

const clock = (unix: bigint, lang: string) =>
  unix > 0n ? new Date(Number(unix) * 1000).toLocaleTimeString(lang === "en" ? "en-GB" : "id-ID", { hour: "2-digit", minute: "2-digit" }) : "";

// TableHead: "Meja 4", guests and who serves, how long it has been open.
export function TableHead({ table, nowSec, onMenu, canClose }: { table: DiningTable; nowSec: number; onMenu(a: BillAction): void; canClose: boolean }) {
  const { t } = useTranslation();
  const lang = useLang();
  return (
    <Flex align="center" gap="3" data-testid="table-head">
      <Box px="3" py="1.5" rounded="md" bg="brand.subtle" color="brand.fg" fontWeight="bold" textStyle="lg">
        {t(`${MT}tableTitle`, { name: table.name })}
      </Box>
      <Box flex="1" minW="0">
        <Text fontWeight="semibold" textStyle="sm" truncate>
          {[t(`${MT}guests`, { n: table.guestCount }), table.waiterName].filter(Boolean).join(" · ")}
        </Text>
        <Text textStyle="xs" color="orange.fg">
          {t(`${MT}openedAgo`, { n: minutesOpen(table, nowSec), at: clock(table.openedAt, lang) })}
        </Text>
      </Box>
      <Menu.Root positioning={{ placement: "bottom-end" }}>
        <Menu.Trigger asChild>
          <IconButton size="sm" variant="outline" aria-label={t(`${MT}tableMenu`)} data-testid="table-menu">
            <EllipsisIcon />
          </IconButton>
        </Menu.Trigger>
        <Portal>
          <Menu.Positioner>
            <Menu.Content minW="48">
              <Menu.Item value="guests" onClick={() => onMenu("guests")} data-testid="table-guests">
                {t(`${MT}changeGuests`)}
              </Menu.Item>
              {canClose && (
                <Menu.Item value="close" color="fg.error" onClick={() => onMenu("close")} data-testid="table-close">
                  {t(`${MT}closeTable`)}
                </Menu.Item>
              )}
            </Menu.Content>
          </Menu.Positioner>
        </Portal>
      </Menu.Root>
    </Flex>
  );
}

// BillTabs: a table split in bills (Pisah bill): one tab per bill.
export function BillTabs({ bills, value, onChange }: { bills: readonly Sale[]; value: string; onChange(id: string): void }) {
  const { t } = useTranslation();
  const lang = useLang();
  if (bills.length < 2) return null;
  return (
    <Flex gap="1.5" wrap="wrap" role="tablist" data-testid="bill-tabs">
      {bills.map((b) => (
        <Button
          key={b.id}
          size="xs"
          role="tab"
          aria-selected={b.id === value}
          variant={b.id === value ? "solid" : "outline"}
          colorPalette={b.id === value ? "brand" : "gray"}
          onClick={() => onChange(b.id)}
          data-testid={`bill-tab-${b.billLabel}`}
        >
          {t(`${MT}bill`, { label: b.billLabel })} · {money(billOwed(b), lang)}
        </Button>
      ))}
    </Flex>
  );
}

// BillBody: the dishes of a bill with where each is (Baru / Di dapur), the
// paid parts of a Bagi rata bill, then the totals.
export function BillBody({ bill }: { bill: Sale }) {
  const { t } = useTranslation();
  const lang = useLang();
  const items = bill.items;
  const qty = items.reduce((n, it) => n + it.qty, 0);
  return (
    <Stack gap="0" data-testid={`bill-${bill.billLabel}`}>
      {items.length === 0 ? (
        <EmptyState.Root size="sm" data-testid="bill-empty">
          <EmptyState.Indicator>
            <UtensilsCrossedIcon />
          </EmptyState.Indicator>
          <EmptyState.Title>{t(`${MT}billEmpty`)}</EmptyState.Title>
        </EmptyState.Root>
      ) : (
        items.map((it) => {
          const st = lineStatus(it);
          return (
            <Flex key={it.id} justify="space-between" gap="3" py="2.5" borderBottomWidth="1px" borderColor="border" data-testid={`bill-line-${it.productName}`}>
              <Box minW="0">
                <Text fontWeight="semibold" textStyle="sm">
                  {it.qty}× {it.productName}
                </Text>
                {it.options.length > 0 && (
                  <Text textStyle="xs" color="ink.muted">
                    {it.options.map((o) => o.name).join(" · ")}
                  </Text>
                )}
                <Badge size="sm" mt="1" variant="subtle" colorPalette={st === "new" ? "gray" : "orange"} data-status={st}>
                  {t(`${MT}status.${st}`, { n: it.firedQty })}
                </Badge>
              </Box>
              <Text fontWeight="semibold" textStyle="sm" fontVariantNumeric="tabular-nums" flexShrink={0}>
                {money(it.lineTotal, lang)}
              </Text>
            </Flex>
          );
        })
      )}
      {bill.splitParts > 0 && (
        <Stack gap="1" py="2.5" data-testid="bill-parts">
          <Text textStyle="sm" fontWeight="semibold">
            {t(`${MT}partsTitle`, { n: bill.splitParts })}
          </Text>
          {Array.from({ length: bill.splitParts }, (_, i) => {
            const paid = bill.tenders.find((x) => x.partNo === i + 1);
            return (
              <Flex key={i} justify="space-between" textStyle="sm" color={paid ? "green.fg" : "ink.muted"} data-testid={`part-${i + 1}`}>
                <Text>{t(`${MT}part`, { n: i + 1 })}</Text>
                <Text fontVariantNumeric="tabular-nums">
                  {paid ? t(`${MT}partPaid`, { amount: money(paid.amount, lang) }) : i === bill.partsPaid ? money(bill.nextPartAmount, lang) : t(`${MT}partOpen`)}
                </Text>
              </Flex>
            );
          })}
        </Stack>
      )}
      <Stack gap="1" pt="3" data-testid="bill-totals">
        <Flex justify="space-between" textStyle="sm" color="ink.muted">
          <Text>{t(`${MT}subtotal`, { n: qty })}</Text>
          <Text fontVariantNumeric="tabular-nums">{money(bill.subtotal, lang)}</Text>
        </Flex>
        {bill.serviceCharge > 0n && (
          <Flex justify="space-between" textStyle="sm" color="ink.muted">
            <Text>{t(`${MT}service`, { rate: (bill.serviceChargeBp / 100).toLocaleString(lang === "en" ? "en" : "id") })}</Text>
            <Text fontVariantNumeric="tabular-nums">{money(bill.serviceCharge, lang)}</Text>
          </Flex>
        )}
        <Flex justify="space-between" align="baseline" pt="1">
          <Text fontWeight="bold" textStyle="sm">
            {t(`${MT}total`)}
          </Text>
          <Text fontWeight="bold" textStyle="2xl" fontVariantNumeric="tabular-nums" data-testid="bill-total">
            {money(bill.total, lang)}
          </Text>
        </Flex>
      </Stack>
    </Stack>
  );
}

// BillActions: the six buttons of the mockup. Bayar (solid) only for the
// till; a Pelayan gets "Minta bill" instead (no money, decision 5).
export function BillActions({ bill, canPay, onAction }: { bill: Sale; canPay: boolean; onAction(a: BillAction): void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const empty = bill.items.length === 0;
  const parts = bill.splitParts > 0;
  return (
    <SimpleGrid columns={2} gap="2" data-testid="bill-actions">
      <Button variant="outline" onClick={() => onAction("add")} disabled={parts && bill.partsPaid > 0} data-testid="bill-add">
        <PlusIcon />
        {t(`${MT}addMenu`)}
      </Button>
      <Button variant="outline" onClick={() => onAction("move")} data-testid="bill-move">
        <ArrowLeftRightIcon />
        {t(`${MT}moveTable`)}
      </Button>
      <Button variant="outline" onClick={() => onAction("merge")} disabled={bill.partsPaid > 0} data-testid="bill-merge">
        <MergeIcon />
        {t(`${MT}mergeTable`)}
      </Button>
      <Button variant="outline" onClick={() => onAction(parts && bill.partsPaid === 0 ? "unsplit" : "split")} disabled={empty || bill.partsPaid > 0} data-testid="bill-split">
        <SplitIcon />
        {t(parts && bill.partsPaid === 0 ? `${MT}unsplit` : `${MT}splitBill`)}
      </Button>
      <Button variant="outline" onClick={() => onAction("print")} disabled={empty} data-testid="bill-print">
        <PrinterIcon />
        {t(`${MT}printBill`)}
      </Button>
      {canPay ? (
        <Button colorPalette="brand" onClick={() => onAction("pay")} disabled={empty} data-testid="bill-pay">
          <BanknoteIcon />
          {parts ? t(`${MT}payPart`, { amount: money(bill.nextPartAmount, lang) }) : t(`${MT}pay`)}
        </Button>
      ) : (
        <Button colorPalette="brand" onClick={() => onAction("askBill")} disabled={empty || bill.billRequestedAt > 0n} data-testid="bill-ask">
          {t(bill.billRequestedAt > 0n ? `${MT}billAsked` : `${MT}askBill`)}
        </Button>
      )}
    </SimpleGrid>
  );
}
