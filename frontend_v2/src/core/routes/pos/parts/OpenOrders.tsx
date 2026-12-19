import { Badge, Box, chakra, EmptyState, Flex, Input, Stack, Tabs, Text } from "@chakra-ui/react";
import { ClipboardListIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { KitchenStatus, type Sale } from "@gen/pos_iface/v1/sale_pb";

import { useLang } from "../../suppliers/format";
import { K, money } from "../words";

const O = `${K}open.`;

// queueLabel: A-027 for queue number 27 ("" = none yet).
export const queueLabel = (n: number) => (n > 0 ? `A-${String(n).padStart(3, "0")}` : "");

// waitedMinutes: how long an order has waited since it was sent.
export const waitedMinutes = (sentAt: bigint, now: number) => Math.max(0, Math.floor((now - Number(sentAt) * 1000) / 60_000));

export type OrderTab = "new" | "waiting";

// OrderTabs switches the till's cart between the order being taken
// ("Pesanan baru") and the orders sent to the kitchen and not paid yet
// ("Belum bayar N"): the Bayar nanti flow (card R3).
export function OrderTabs({ value, waiting, onChange }: { value: OrderTab; waiting: number; onChange(v: OrderTab): void }) {
  const { t } = useTranslation();
  return (
    <Tabs.Root value={value} onValueChange={({ value: v }) => onChange(v as OrderTab)} variant="enclosed" size="sm" fitted>
      <Tabs.List w="full">
        <Tabs.Trigger value="new" data-testid="tab-new">
          {t(`${O}newTab`)}
        </Tabs.Trigger>
        <Tabs.Trigger value="waiting" data-testid="tab-waiting">
          {t(`${O}waitingTab`)}
          {waiting > 0 && (
            <Badge size="sm" colorPalette="brand" variant="solid" rounded="full">
              {waiting}
            </Badge>
          )}
        </Tabs.Trigger>
      </Tabs.List>
    </Tabs.Root>
  );
}

// OrderName is the order's queue number and the name it is called by (sent
// with Kirim ke dapur). The number comes when the order is first sent.
export function OrderName({ queueNo, value, onChange, readOnly }: { queueNo: number; value: string; onChange(v: string): void; readOnly?: boolean }) {
  const { t } = useTranslation();
  return (
    <Flex align="center" gap="3">
      <Box px="2.5" py="1.5" rounded="md" bg="brand.subtle" color="brand.fg" fontWeight="bold" fontVariantNumeric="tabular-nums" minW="16" textAlign="center" data-testid="order-queue">
        {queueLabel(queueNo) || "A-…"}
      </Box>
      <Input
        size="sm"
        value={value}
        maxLength={60}
        readOnly={readOnly}
        placeholder={t(`${O}namePlaceholder`)}
        aria-label={t(`${O}name`)}
        onChange={(e) => onChange(e.currentTarget.value)}
        data-testid="order-name"
      />
    </Flex>
  );
}

// OpenOrderList is the Belum bayar tab: each unpaid order with its number,
// name, item count, minutes waiting, kitchen state and total. Tapping one
// opens it in the till, to add dishes or to pay.
export function OpenOrderList({ orders, now, onOpen }: { orders: readonly Sale[]; now: number; onOpen(s: Sale): void }) {
  const { t } = useTranslation();
  const lang = useLang();
  if (orders.length === 0) {
    return (
      <EmptyState.Root size="sm" data-testid="open-empty">
        <EmptyState.Content>
          <EmptyState.Indicator>
            <ClipboardListIcon />
          </EmptyState.Indicator>
          <EmptyState.Title>{t(`${O}empty`)}</EmptyState.Title>
        </EmptyState.Content>
      </EmptyState.Root>
    );
  }
  return (
    <Stack gap="0" data-testid="open-orders">
      {orders.map((o) => {
        const items = o.items.reduce((n, i) => n + i.qty, 0);
        return (
          <chakra.button
            key={o.id}
            type="button"
            display="flex"
            alignItems="center"
            gap="3"
            py="3"
            px="1"
            textAlign="start"
            borderBottomWidth="1px"
            borderColor="border"
            _hover={{ bg: "bg.muted" }}
            onClick={() => onOpen(o)}
            data-testid={`open-${queueLabel(o.queueNo)}`}
          >
            <Text fontWeight="bold" color="brand.fg" fontVariantNumeric="tabular-nums" minW="14">
              {queueLabel(o.queueNo)}
            </Text>
            <Box flex="1" minW="0">
              <Text fontWeight="semibold" truncate>
                {o.orderName || "—"}
              </Text>
              <Text textStyle="xs" color="ink.muted">
                {t(`${O}meta`, { n: items, min: waitedMinutes(o.sentAt, now) })}
              </Text>
            </Box>
            <KitchenBadge status={o.kitchenStatus} />
            <Text fontWeight="semibold" fontVariantNumeric="tabular-nums" minW="20" textAlign="end">
              {money(o.total, lang)}
            </Text>
          </chakra.button>
        );
      })}
      <Text textStyle="xs" color="ink.muted" mt="3">
        {t(`${O}hint`)}
      </Text>
    </Stack>
  );
}

// KitchenBadge: where an open order is in the kitchen, from the order's
// kitchen tickets (Sale.kitchen_status, card R8): Di dapur until the kitchen
// screen says Selesai, then Siap, then Diantar. An order never shown on a
// kitchen screen reads Di dapur (it was sent).
export function KitchenBadge({ status }: { status: KitchenStatus }) {
  const { t } = useTranslation();
  const look =
    status === KitchenStatus.READY
      ? { palette: "green", key: "ready" }
      : status === KitchenStatus.SERVED
        ? { palette: "gray", key: "served" }
        : { palette: "orange", key: "inKitchen" };
  return (
    <Badge colorPalette={look.palette} variant={status === KitchenStatus.READY ? "solid" : "subtle"} size="sm" data-testid="open-kitchen-status" data-status={look.key}>
      {t(`${O}${look.key}`)}
    </Badge>
  );
}
