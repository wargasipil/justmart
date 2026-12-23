import { Badge, Box, Button, Flex, Stack, Text } from "@chakra-ui/react";
import { DetailPage, type NotificationItem } from "@wargasipil/san-ui-kit";
import { notify } from "../../../core/lib/notify";
import { BellRingIcon, PrinterIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Role } from "@gen/auth_iface/v1/policy_pb";
import { KitchenStatus, type Sale } from "@gen/pos_iface/v1/sale_pb";
import { type ReadyOrder, TicketKind, TicketPrintState } from "@gen/pos_iface/v1/kitchen_pb";

import { useAuth } from "../../../core/lib/auth";
import { serverFieldError } from "../../../core/lib/formErrors";
import { MK, queueLabel, ticketTitle } from "./model";
import { useMarkServed, useReady, useReprint, useSaleTickets } from "./queries";

const STATUS: Record<number, { key: string; palette: string }> = {
  [KitchenStatus.IN_KITCHEN]: { key: "inKitchen", palette: "orange" },
  [KitchenStatus.READY]: { key: "ready", palette: "green" },
  [KitchenStatus.SERVED]: { key: "served", palette: "gray" },
};

// readyName: how a Siap order is called out ("Meja 4", "A-032 Budi").
export function readyName(o: ReadyOrder, t: (k: string, v?: Record<string, unknown>) => string): string {
  if (o.tableName) return t(`${MK}table`, { name: o.tableName });
  return [queueLabel(o.queueNo), o.orderName].filter(Boolean).join(" ");
}

function useFail() {
  const { t } = useTranslation();
  return (err: unknown) => notify.failed({ title: t(`${MK}failed`), description: serverFieldError(err).message, error: err });
}

// OrderKitchenSection is the order page's "Dapur" card (pack slot
// orderDetailSections, card R8): where the order is (Di dapur / Siap /
// Diantar), each ticket (station, round, time, printed or not) with "Cetak
// ulang", and "Antar" on a Siap order.
export function OrderKitchenSection({ sale }: { sale: Sale }) {
  const { t } = useTranslation();
  const tr = (k: string, v?: Record<string, unknown>) => t(k, v ?? {}) as string;
  const q = useSaleTickets(sale.id);
  const reprint = useReprint();
  const served = useMarkServed();
  const fail = useFail();
  const tickets = q.data?.tickets ?? [];
  if (tickets.length === 0) return null;
  const st = STATUS[q.data?.status ?? KitchenStatus.UNSPECIFIED];
  return (
    <DetailPage.Card title={t(`${MK}orderCard`)} count={tickets.length} data-testid="card-kitchen">
      <Flex align="center" gap="2" mb="2">
        {st && (
          <Badge colorPalette={st.palette} variant={st.key === "ready" ? "solid" : "subtle"} data-testid="order-kitchen-status">
            {t(`${MK}status.${st.key}`)}
          </Badge>
        )}
        {q.data?.status === KitchenStatus.READY && (
          <Button size="xs" ms="auto" colorPalette="green" onClick={() => served.mutateAsync(sale.id).then(() => notify(t(`${MK}servedDone`), "success"), fail)} data-testid="order-serve">
            {t(`${MK}serve`)}
          </Button>
        )}
      </Flex>
      <Stack gap="0">
        {tickets.map((tk) => {
          const at = new Date(Number(tk.createdAt) * 1000).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
          const isVoid = tk.kind === TicketKind.VOID;
          return (
            <Flex key={tk.id} gap="3" py="2" borderBottomWidth="1px" borderColor="border" _last={{ borderBottomWidth: "0" }} align="start" data-testid="order-ticket">
              <Box flex="1" minW="0">
                <Text textStyle="sm" fontWeight="semibold">
                  {isVoid ? `${t(`${MK}batal`)} · ` : ""}
                  {tk.stationName} · {isVoid ? at : `${t(`${MK}round`, { n: tk.round })} · ${at}`}
                </Text>
                <Text textStyle="xs" color="ink.muted">
                  {tk.lines.map((l) => `${l.qty}× ${l.productName}`).join(", ")}
                </Text>
                <Text textStyle="xs" color={tk.printState === TicketPrintState.FAILED ? "fg.error" : "ink.muted"}>
                  {t(`${MK}print.${TicketPrintState[tk.printState] ?? "NONE"}`)}
                  {tk.printError ? ` · ${tk.printError}` : ""}
                </Text>
              </Box>
              {tk.printState !== TicketPrintState.NONE && (
                <Button
                  size="xs"
                  variant="outline"
                  loading={reprint.isPending && reprint.variables === tk.id}
                  onClick={() => reprint.mutateAsync(tk.id).then(() => notify(t(`${MK}reprinted`), "success"), fail)}
                  aria-label={t(`${MK}reprintOf`, { title: ticketTitle(tk, tr) })}
                  data-testid="order-reprint"
                >
                  <PrinterIcon />
                  {t(`${MK}reprint`)}
                </Button>
              )}
            </Flex>
          );
        })}
      </Stack>
    </DetailPage.Card>
  );
}

// ReadyList: the orders the kitchen finished ("Siap"), each with "Antar"
// (Meja's bell button, for the Pelayan whose screen has no top bar).
export function ReadyList({ orders, onOpen }: { orders: readonly ReadyOrder[]; onOpen?: (o: ReadyOrder) => void }) {
  const { t } = useTranslation();
  const tr = (k: string, v?: Record<string, unknown>) => t(k, v ?? {}) as string;
  const served = useMarkServed();
  const fail = useFail();
  if (orders.length === 0)
    return (
      <Text textStyle="sm" color="ink.muted" p="3" data-testid="ready-empty">
        {t(`${MK}readyEmpty`)}
      </Text>
    );
  return (
    <Stack gap="0" data-testid="ready-list">
      {orders.map((o) => (
        <Flex key={o.saleId} align="center" gap="3" px="3" py="2.5" borderBottomWidth="1px" borderColor="border" _last={{ borderBottomWidth: "0" }} data-testid={`ready-${readyName(o, tr)}`}>
          <BellRingIcon size={16} color="var(--chakra-colors-green-solid)" />
          <Box flex="1" minW="0" cursor={onOpen ? "pointer" : undefined} onClick={() => onOpen?.(o)}>
            <Text fontWeight="semibold" textStyle="sm">
              {readyName(o, tr)}
            </Text>
            <Text textStyle="xs" color="ink.muted">
              {[o.waiterName, t(`${MK}readyAgo`, { n: Math.max(0, Math.floor((Date.now() / 1000 - Number(o.readyAt)) / 60)) })].filter(Boolean).join(" · ")}
            </Text>
          </Box>
          <Button size="sm" colorPalette="green" onClick={() => served.mutateAsync(o.saleId).then(() => notify(t(`${MK}servedDone`), "success"), fail)} data-testid="ready-serve">
            {t(`${MK}serve`)}
          </Button>
        </Flex>
      ))}
    </Stack>
  );
}

// useReadyNotes is the bell's source (pack slot bellProviders): each Siap
// order is an item until someone marks it Diantar. The till and the managers
// (the Pelayan's Meja screen has its own list); the kitchen never.
export function useReadyNotes(): { items: NotificationItem[]; loading?: boolean } {
  const { t } = useTranslation();
  const tr = (k: string, v?: Record<string, unknown>) => t(k, v ?? {}) as string;
  const { user } = useAuth();
  const enabled = !!user && user.role !== Role.KITCHEN;
  const q = useReady(enabled);
  const items: NotificationItem[] = (enabled ? (q.data ?? []) : []).map((o) => ({
    id: `ready:${o.saleId}:${o.readyAt}`,
    title: t(`${MK}bellTitle`, { name: readyName(o, tr) }),
    detail: [o.waiterName, t(`${MK}readyAgo`, { n: Math.max(0, Math.floor((Date.now() / 1000 - Number(o.readyAt)) / 60)) })].filter(Boolean).join(" · "),
    source: t(`${MK}bellSource`),
    status: "passed",
    unread: true,
    href: o.tableId ? "/tables" : "/pos",
  }));
  return { items, loading: enabled && q.isPending };
}
