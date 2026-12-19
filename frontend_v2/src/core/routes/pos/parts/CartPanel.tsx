import { Box, Button, chakra, CloseButton, Drawer, Flex, Kbd, Portal, Stack, Text } from "@chakra-ui/react";
import { EmptyState, MINUS } from "@wargasipil/san-ui-kit";
import { ChefHatIcon, ChevronRightIcon, ShoppingCartIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import type { Customer } from "@gen/customer_iface/v1/customer_pb";
import type { Product } from "@gen/inventory_iface/v1/product_pb";
import type { Prescription } from "@gen/prescription_iface/v1/prescription_pb";
import type { Sale, SaleItem } from "@gen/pos_iface/v1/sale_pb";

import { useLang } from "../../suppliers/format";
import type { FinishProblem } from "../model/cart";
import type { PosCart } from "../usePosCart";
import type { PosPayment } from "../usePosPayment";
import { K, money } from "../words";
import { CartAlerts, CartLineRow, CustomerBox, Totals } from "./Cart";
import { OpenOrderList, OrderName, type OrderTab, OrderTabs } from "./OpenOrders";
import { Extras, PaymentBox } from "./Payment";

// rateText: basis points as a percentage ("5%", "7,5%").
export function rateText(bp: number, lang: string): string {
  return `${(bp / 100).toLocaleString(lang === "en" ? "en-GB" : "id-ID", { maximumFractionDigits: 2 })}%`;
}

// OpenOrdersProps: the Bayar nanti flow (card R3, a pack with features.openOrders
// whose counter flow is Bayar nanti): the two tabs, the order's name, and
// Kirim ke dapur in place of paying.
export interface OpenOrdersProps {
  tab: OrderTab;
  onTab(v: OrderTab): void;
  orders: readonly Sale[];
  now: number;
  onOpen(s: Sale): void;
  name: string;
  onName(v: string): void;
  onSend(): void;
  sending: boolean;
}

export interface CartPanelProps {
  sale: Sale | null;
  cart: PosCart;
  pay: PosPayment;
  pharmacy: boolean;
  customer: Customer | null | undefined;
  rx: Prescription | null | undefined;
  products: ReadonlyMap<string, Product>;
  rxMissing: ReadonlySet<string>;
  problem: FinishProblem;
  onPickCustomer(): void;
  onAttachRx(): void;
  onFinish(): void;
  // Bagi bayar (features.splitPayment): opens the split dialog.
  onSplit?: () => void;
  // Bayar nanti (features.openOrders with the counter flow on Bayar nanti).
  open?: OpenOrdersProps;
  // Menu options (card R6): "Ubah" on a line of a dish with options (the
  // pack's options dialog).
  onEditOptions?: (item: SaleItem) => void;
}

// CartPanel is the right side of the cashier (on phones, the cart sheet):
// the customer, the warning bars and the lines scroll in their own area;
// pinned at the bottom are the totals, the payment and the solid Selesai (F8).
export function CartPanel(p: CartPanelProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const items = p.sale?.items ?? [];
  const count = items.reduce((n, i) => n + i.qty, 0);
  // subtotal is the lines after their own discounts; the discount row is
  // the cart discount on top (the server's arithmetic).
  const discount = p.sale?.cartDiscount ?? 0n;
  const service = p.sale?.serviceCharge ?? 0n;
  const o = p.open;
  const sent = (p.sale?.sentAt ?? 0n) > 0n;
  // Bayar nanti: a new order is sent to the kitchen, not paid; an order
  // opened from Belum bayar is paid (and may send what was added).
  const sendFirst = !!o && !sent;
  if (o && o.tab === "waiting") {
    return (
      <Box display="flex" flexDirection="column" flex="1" h="full" minH="0" data-testid="pos-cart">
        <Stack gap="3" p="4" flex="1" minH="0" overflowY="auto">
          <OrderTabs value={o.tab} waiting={o.orders.length} onChange={o.onTab} />
          <OpenOrderList orders={o.orders} now={o.now} onOpen={o.onOpen} />
        </Stack>
      </Box>
    );
  }
  return (
    <Box display="flex" flexDirection="column" flex="1" h="full" minH="0" data-testid="pos-cart">
      <Stack gap="3" p="4" flex="1" minH="0" overflowY="auto">
        {o && <OrderTabs value={o.tab} waiting={o.orders.length} onChange={o.onTab} />}
        {o && <OrderName queueNo={p.sale?.queueNo ?? 0} value={o.name} onChange={o.onName} readOnly={sent} />}
        <CustomerBox customer={p.sale?.customerId ? p.customer : null} onPick={p.onPickCustomer} onClear={() => void p.cart.setCustomer("")} />
        <CartAlerts
          pharmacy={p.pharmacy}
          rx={p.rx}
          rxAttached={!!p.sale?.prescriptionId}
          rxMissing={p.rxMissing.size}
          onAttach={p.onAttachRx}
          onDetach={() => void p.cart.detachPrescription()}
        />
        {items.length === 0 ? (
          <EmptyState.Root size="sm" data-testid="pos-empty">
            <EmptyState.Indicator>
              <ShoppingCartIcon />
            </EmptyState.Indicator>
            <EmptyState.Title>{t(`${K}cartEmpty`)}</EmptyState.Title>
            <EmptyState.Description>{t(`${K}cartEmptyHint`)}</EmptyState.Description>
          </EmptyState.Root>
        ) : (
          <Box>
            {items.map((it) => (
              <CartLineRow
                key={it.id}
                item={it}
                product={p.products.get(it.productId)}
                rxMissing={p.rxMissing.has(it.id)}
                onQty={(q) => void p.cart.changeQty(it.id, q)}
                onUnit={(u) => void p.cart.changeUnit(it, u)}
                onDiscount={(type, v) => void p.cart.setLineDiscount(it.id, type, v)}
                onClearDiscount={() => void p.cart.clearLineDiscount(it.id)}
                onEditOptions={
                  p.onEditOptions && (it.options.length > 0 || (p.products.get(it.productId)?.optionGroups ?? 0) > 0)
                    ? () => p.onEditOptions?.(it)
                    : undefined
                }
              />
            ))}
          </Box>
        )}
      </Stack>
      <Box p="4" borderTopWidth="1px" borderColor="border" bg="surface" flexShrink={0} data-testid="pos-pay-block">
        <Totals
          lines={[
            { id: "subtotal", label: t(`${K}subtotal`, { n: count }), value: money(p.sale?.subtotal ?? 0n, lang), tone: "muted" },
            ...(discount > 0n ? [{ id: "discount", label: t(`${K}discount`), value: `${MINUS} ${money(discount, lang)}`, tone: "muted" as const }] : []),
            ...((p.sale?.biayaJasa ?? 0n) > 0n ? [{ id: "fee", label: t(`${K}fee`), value: money(p.sale!.biayaJasa, lang), tone: "muted" as const }] : []),
            ...(service > 0n
              ? [{ id: "service", label: t(`${K}service`, { rate: rateText(p.sale!.serviceChargeBp, lang) }), value: money(service, lang), tone: "muted" as const }]
              : []),
            { id: "total", label: t(`${K}total`), value: money(p.sale?.total ?? 0n, lang), tone: "total" },
          ]}
        />
        <Box mt="2">
          <Extras pay={p.pay} pharmacy={p.pharmacy} />
        </Box>
        {sendFirst ? (
          <>
            <Button
              mt="3"
              w="full"
              size="xl"
              colorPalette="brand"
              aria-disabled={items.length === 0 || undefined}
              opacity={items.length === 0 ? 0.6 : 1}
              loading={o!.sending}
              onClick={o!.onSend}
              data-testid="pos-send"
            >
              <ChefHatIcon />
              {t(`${K}open.send`)}
              <Kbd size="sm" variant="plain" color="brand.contrast" opacity={0.8} hideBelow="md">
                F8
              </Kbd>
            </Button>
            <Text textStyle="xs" color="ink.muted" textAlign="center" mt="1.5">
              {t(`${K}open.sendNote`)}
            </Text>
          </>
        ) : (
          <>
            <Box mt="3">
              <PaymentBox pay={p.pay} />
            </Box>
            {o && sent && (
              <Button mt="3" w="full" variant="outline" loading={o.sending} onClick={o.onSend} data-testid="pos-send-more">
                <ChefHatIcon />
                {t(`${K}open.sendMore`)}
              </Button>
            )}
            <Button
              mt="3"
              w="full"
              size="xl"
              colorPalette="brand"
              aria-disabled={p.problem !== null || undefined}
              opacity={p.problem ? 0.6 : 1}
              loading={p.cart.completing}
              onClick={p.onFinish}
              data-testid="pos-finish"
            >
              {t(`${K}finish`)}
              <Kbd size="sm" variant="plain" color="brand.contrast" opacity={0.8} hideBelow="md">
                F8
              </Kbd>
            </Button>
            {p.problem && p.problem !== "empty" && (
              <Text textStyle="xs" color="ink.muted" textAlign="center" mt="1.5" data-testid="pos-problem">
                {t(`${K}problem.${p.problem}`)}
              </Text>
            )}
            {p.onSplit && items.length > 0 && !p.pay.credit && (
              <Button mt="1" w="full" size="sm" variant="plain" color="brand.fg" onClick={p.onSplit} data-testid="pos-split-open">
                {t(`${K}split.open`)}
              </Button>
            )}
          </>
        )}
      </Box>
    </Box>
  );
}

export interface PhoneCartProps {
  items: number;
  total: bigint;
  open: boolean;
  onOpenChange(open: boolean): void;
  children: ReactNode;
}

// PhoneCart is the cart on a phone: a solid bar at the bottom ("6 · Keranjang
// · Rp 102.500 · Bayar") that opens the cart and the payment as a
// full-height sheet.
export function PhoneCart({ items, total, open, onOpenChange, children }: PhoneCartProps) {
  const { t } = useTranslation();
  const lang = useLang();
  return (
    <>
      <Box position="fixed" insetX="0" bottom="0" p="3" pb="calc(0.75rem + env(safe-area-inset-bottom))" bg="page" zIndex="sticky">
        <chakra.button
          type="button"
          w="full"
          display="flex"
          alignItems="center"
          gap="3"
          px="4"
          py="3"
          rounded="xl"
          bg="brand.solid"
          color="brand.contrast"
          boxShadow="lg"
          aria-label={t(`${K}cartBar`, { n: items, total: money(total, lang) })}
          onClick={() => onOpenChange(true)}
          data-testid="pos-cart-bar"
        >
          <chakra.span display="flex" alignItems="center" justifyContent="center" boxSize="8" rounded="full" bg="whiteAlpha.300" fontWeight="bold">
            {items}
          </chakra.span>
          <chakra.span display="flex" flexDirection="column" alignItems="start" lineHeight="1.2">
            <chakra.span textStyle="xs" opacity={0.85}>
              {t(`${K}cart`)}
            </chakra.span>
            <chakra.span fontWeight="bold" fontVariantNumeric="tabular-nums">
              {money(total, lang)}
            </chakra.span>
          </chakra.span>
          <chakra.span ms="auto" display="flex" alignItems="center" gap="1" fontWeight="bold">
            {t(`${K}payNow`)}
            <ChevronRightIcon size={18} />
          </chakra.span>
        </chakra.button>
      </Box>
      <Drawer.Root open={open} onOpenChange={({ open: o }) => onOpenChange(o)} placement="bottom" size="full">
        <Portal>
          <Drawer.Backdrop />
          <Drawer.Positioner>
            <Drawer.Content data-testid="pos-cart-sheet">
              <Flex align="center" px="4" h="12" borderBottomWidth="1px" borderColor="border" flexShrink={0}>
                <Drawer.Title asChild>
                  <Text fontWeight="bold">{t(`${K}cart`)}</Text>
                </Drawer.Title>
                <Drawer.CloseTrigger asChild position="static" ms="auto">
                  <CloseButton size="sm" aria-label={t(`${K}close`)} />
                </Drawer.CloseTrigger>
              </Flex>
              <Box flex="1" minH="0" display="flex" flexDirection="column">
                {children}
              </Box>
            </Drawer.Content>
          </Drawer.Positioner>
        </Portal>
      </Drawer.Root>
    </>
  );
}
