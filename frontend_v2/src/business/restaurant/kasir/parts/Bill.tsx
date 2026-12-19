import { Box, Button, Flex, Grid, IconButton, Input, Menu, Portal, Stack, Text } from "@chakra-ui/react";
import { EmptyState, icons } from "@wargasipil/san-ui-kit";
import { BikeIcon, EllipsisIcon, PencilIcon, ShoppingBagIcon, UtensilsCrossedIcon, UtensilsIcon } from "lucide-react";
import type { Ref } from "react";
import { useTranslation } from "react-i18next";

import type { Product } from "@gen/inventory_iface/v1/product_pb";
import type { Sale, SaleItem } from "@gen/pos_iface/v1/sale_pb";

import { rateText } from "../../../../core/routes/pos/parts/CartPanel";
import { Stepper } from "../../../../core/routes/pos/parts/Cart";
import { queueLabel } from "../../../../core/routes/pos/parts/OpenOrders";
import { useLang } from "../../../../core/routes/suppliers/format";
import { money } from "../../../../core/routes/pos/words";
import { ORDER_KINDS, type OrderKind } from "../model";
import { KR } from "../useKasir";

const KIND_ICON = { dineIn: UtensilsIcon, takeaway: ShoppingBagIcon, ojol: BikeIcon } as const;

// OrderTypes: Makan di sini / Bawa pulang / Ojol (F3 steps through them).
export function OrderTypes({ value, onChange }: { value: OrderKind; onChange(k: OrderKind): void }) {
  const { t } = useTranslation();
  return (
    <Grid templateColumns="repeat(3, 1fr)" gap="1" p="1" bg="bg.muted" rounded="lg" role="radiogroup" aria-label={t(`${KR}orderType`)} data-testid="kasir-type">
      {ORDER_KINDS.map((k) => {
        const Icon = KIND_ICON[k];
        const on = k === value;
        return (
          <Button
            key={k}
            size="sm"
            variant={on ? "outline" : "ghost"}
            bg={on ? "surface" : undefined}
            colorPalette={on ? "brand" : "gray"}
            color={on ? "brand.fg" : "ink.muted"}
            role="radio"
            aria-checked={on}
            onClick={() => onChange(k)}
            data-testid={`type-${k}`}
          >
            <Icon />
            {t(`${KR}type.${k}`)}
          </Button>
        );
      })}
    </Grid>
  );
}

export interface OrderHeadProps {
  queueNo: number;
  name: string;
  onName(v: string): void;
  onCommit(): void;
  nameRef?: Ref<HTMLInputElement>;
  onCustomer(): void;
  onClear?: () => void;
}

// OrderHead: the order's queue number, the name it is called by ("ketuk
// untuk ubah": typed in place) and the order's menu.
export function OrderHead({ queueNo, name, onName, onCommit, nameRef, onCustomer, onClear }: OrderHeadProps) {
  const { t } = useTranslation();
  return (
    <Flex align="center" gap="3">
      <Box px="2.5" py="1.5" rounded="md" bg="brand.subtle" color="brand.fg" fontWeight="bold" fontVariantNumeric="tabular-nums" minW="16" textAlign="center" data-testid="order-queue">
        {queueLabel(queueNo) || "A-…"}
      </Box>
      <Box flex="1" minW="0">
        <Input
          ref={nameRef}
          variant="flushed"
          size="sm"
          fontWeight="semibold"
          value={name}
          maxLength={60}
          placeholder={t(`${KR}namePlaceholder`)}
          aria-label={t(`${KR}name`)}
          onChange={(e) => onName(e.currentTarget.value)}
          onBlur={onCommit}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
          data-testid="order-name"
        />
        <Text textStyle="xs" color="ink.muted" mt="0.5">
          {t(`${KR}nameHint`)}
        </Text>
      </Box>
      <Menu.Root positioning={{ placement: "bottom-end" }}>
        <Menu.Trigger asChild>
          <IconButton size="sm" variant="outline" aria-label={t(`${KR}orderMenu`)} data-testid="order-menu">
            <EllipsisIcon />
          </IconButton>
        </Menu.Trigger>
        <Portal>
          <Menu.Positioner>
            <Menu.Content minW="48">
              <Menu.Item value="customer" onClick={onCustomer}>
                {t(`${KR}customer`)}
              </Menu.Item>
              {onClear && (
                <Menu.Item value="clear" color="fg.error" onClick={onClear} data-testid="order-clear">
                  {t(`${KR}clear`)}
                </Menu.Item>
              )}
            </Menu.Content>
          </Menu.Positioner>
        </Portal>
      </Menu.Root>
    </Flex>
  );
}

// optionsText: "Less sugar · Extra shot +Rp 5.000".
function optionsText(item: SaleItem, lang: "id" | "en") {
  return item.options.map((o) => (o.priceDelta > 0n ? `${o.name} +${money(o.priceDelta, lang)}` : o.name)).join(" · ");
}

export interface BillLineProps {
  item: SaleItem;
  product: Product | undefined;
  onQty(q: number): void;
  onEdit?: () => void;
}

// BillLine: a dish in the bill, its options and the kitchen note, the qty,
// the price each, Ubah (options and note) and remove.
export function BillLine({ item, product, onQty, onEdit }: BillLineProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const name = item.productName || product?.name || "…";
  const sku = product?.sku ?? item.productId;
  const opts = optionsText(item, lang);
  return (
    <Box py="3" borderBottomWidth="1px" borderColor="border" _last={{ borderBottomWidth: "0" }} data-testid={`line-${sku}`}>
      <Flex justify="space-between" gap="3">
        <Box minW="0">
          <Text fontWeight="semibold" textStyle="sm">
            {name}
          </Text>
          {opts && (
            <Text textStyle="xs" color="ink.muted" data-testid={`line-options-${sku}`}>
              {opts}
            </Text>
          )}
          {item.note && (
            <Text textStyle="xs" color="orange.fg" data-testid={`line-note-${sku}`}>
              {t(`${KR}note`, { note: item.note })}
            </Text>
          )}
        </Box>
        <Text fontWeight="semibold" textStyle="sm" fontVariantNumeric="tabular-nums" data-testid={`line-total-${sku}`}>
          {money(item.lineTotal, lang)}
        </Text>
      </Flex>
      <Flex align="center" gap="2" mt="2">
        <Stepper value={item.qty} onChange={onQty} name={name} testId={`step-${sku}`} />
        <Text textStyle="xs" color="ink.muted" fontVariantNumeric="tabular-nums">
          × {money(item.unitPriceSnapshot, lang)}
        </Text>
        {onEdit && (
          <Button size="xs" variant="plain" color="brand.fg" px="0" onClick={onEdit} aria-label={t("v2.pos.editOptionsOf", { name })} data-testid={`line-edit-${sku}`}>
            <PencilIcon />
            {t("v2.pos.editOptions")}
          </Button>
        )}
        <IconButton ms="auto" size="xs" variant="ghost" color="ink.muted" aria-label={t("v2.pos.remove", { name })} onClick={() => onQty(0)} data-testid={`remove-${sku}`}>
          <icons.delete />
        </IconButton>
      </Flex>
    </Box>
  );
}

export interface BillLinesProps {
  sale: Sale | null;
  products: ReadonlyMap<string, Product>;
  onQty(item: SaleItem, q: number): void;
  onEdit?: (item: SaleItem) => void;
}

// BillLines: the dishes, or what to do when there are none.
export function BillLines({ sale, products, onQty, onEdit }: BillLinesProps) {
  const { t } = useTranslation();
  const items = sale?.items ?? [];
  if (items.length === 0) {
    return (
      <EmptyState.Root size="sm" data-testid="kasir-bill-empty">
        <EmptyState.Indicator>
          <UtensilsCrossedIcon />
        </EmptyState.Indicator>
        <EmptyState.Title>{t(`${KR}billEmpty`)}</EmptyState.Title>
        <EmptyState.Description>{t(`${KR}billEmptyHint`)}</EmptyState.Description>
      </EmptyState.Root>
    );
  }
  return (
    <Box data-testid="kasir-lines">
      {items.map((it) => {
        const p = products.get(it.productId);
        const editable = !!onEdit && ((p?.optionGroups ?? 0) > 0 || it.note !== "" || it.options.length > 0);
        return <BillLine key={it.id} item={it} product={p} onQty={(q) => onQty(it, q)} onEdit={editable ? () => onEdit!(it) : undefined} />;
      })}
    </Box>
  );
}

// BillTotals: Subtotal · N item, Servis n% (when the shop charges it) and the
// big TOTAL.
export function BillTotals({ sale, items, big = true }: { sale: Sale | null; items: number; big?: boolean }) {
  const { t } = useTranslation();
  const lang = useLang();
  const service = sale?.serviceCharge ?? 0n;
  const discount = sale?.cartDiscount ?? 0n;
  return (
    <Stack gap="1" data-testid="kasir-totals">
      <Flex justify="space-between" textStyle="sm" color="ink.muted">
        <Text>{t(`${KR}subtotal`, { n: items })}</Text>
        <Text fontVariantNumeric="tabular-nums">{money(sale?.subtotal ?? 0n, lang)}</Text>
      </Flex>
      {discount > 0n && (
        <Flex justify="space-between" textStyle="sm" color="green.fg">
          <Text>{t("v2.pos.cartDiscount")}</Text>
          <Text fontVariantNumeric="tabular-nums">−{money(discount, lang)}</Text>
        </Flex>
      )}
      {service > 0n && (
        <Flex justify="space-between" textStyle="sm" color="ink.muted" data-testid="total-service">
          <Text>{t("v2.pos.service", { rate: rateText(sale?.serviceChargeBp ?? 0, lang) })}</Text>
          <Text fontVariantNumeric="tabular-nums">{money(service, lang)}</Text>
        </Flex>
      )}
      <Flex justify="space-between" align="baseline" mt="1">
        <Text fontWeight="bold" textStyle={big ? "sm" : "md"} textTransform={big ? "uppercase" : undefined}>
          {t(`${KR}total`)}
        </Text>
        <Text fontWeight="bold" textStyle={big ? "3xl" : "lg"} fontVariantNumeric="tabular-nums" data-testid="total-total">
          {money(sale?.total ?? 0n, lang)}
        </Text>
      </Flex>
    </Stack>
  );
}
