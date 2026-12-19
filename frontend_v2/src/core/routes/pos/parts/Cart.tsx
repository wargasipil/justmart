import { Alert, Badge, Box, Button, chakra, Flex, Group, IconButton, Input, Kbd, Menu, Popover, Portal, Stack, Text } from "@chakra-ui/react";
import { Avatar, icons, MINUS, MoneyInput } from "@wargasipil/san-ui-kit";
import { ChevronDownIcon, FileTextIcon, MinusIcon, PencilIcon, PercentIcon, PlusIcon, UserPlusIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Customer } from "@gen/customer_iface/v1/customer_pb";
import type { Product } from "@gen/inventory_iface/v1/product_pb";
import type { Prescription } from "@gen/prescription_iface/v1/prescription_pb";
import type { SaleItem } from "@gen/pos_iface/v1/sale_pb";

import { useLang } from "../../suppliers/format";
import { type DiscountType, discountFromWire, linePrice, nudge } from "../model/cart";
import { cap, K, money } from "../words";

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");

// CustomerBox is the top of the cart: who buys, or "Pelanggan umum", with
// Ganti / Pilih (F4) and remove.
export function CustomerBox({ customer, onPick, onClear }: { customer: Customer | null | undefined; onPick(): void; onClear(): void }) {
  const { t } = useTranslation();
  return (
    <Flex align="center" gap="3" data-testid="pos-customer" role="group" aria-label={t(`${K}customerBox`)}>
      <Avatar size="sm" icon={customer ? <Text as="span" textStyle="xs" fontWeight="bold">{initials(customer.name)}</Text> : undefined} />
      <Flex direction="column" flex="1" minW="0">
        <Text fontWeight="semibold" truncate>
          {customer?.name ?? t(`${K}walkIn`)}
        </Text>
        <Text textStyle="xs" color="ink.muted" truncate>
          {customer ? customer.phone || "—" : t(`${K}walkInHint`)}
        </Text>
      </Flex>
      {customer && (
        <IconButton size="sm" variant="ghost" color="ink.muted" aria-label={t(`${K}clearCustomer`)} onClick={onClear}>
          <icons.close />
        </IconButton>
      )}
      <Button size="sm" variant="outline" onClick={onPick} data-testid="pos-pick-customer">
        <UserPlusIcon />
        {customer ? t(`${K}change`) : t(`${K}pick`)}
        <Kbd size="sm" hideBelow="md">
          F4
        </Kbd>
      </Button>
    </Flex>
  );
}

export interface CartAlertsProps {
  pharmacy: boolean;
  rx: Prescription | null | undefined;
  rxAttached: boolean;
  rxMissing: number;
  onAttach(): void;
  onDetach(): void;
}

// CartAlerts are the bars over the lines (pharmacy): red with the patient's
// allergy from the attached prescription, amber while a prescription-only
// medicine has no prescription (Lampirkan resep, F5), the attached one in
// blue with Lepas. With none needed and none attached, a quiet "Lampirkan
// resep" still lets the cashier attach one (a resep brought along, or any
// sale while "Wajib scan resep" is off).
export function CartAlerts({ pharmacy, rx, rxAttached, rxMissing, onAttach, onDetach }: CartAlertsProps) {
  const { t } = useTranslation();
  if (!pharmacy) return null;
  if (!rxAttached && rxMissing === 0) {
    return (
      <Flex align="center" gap="2" color="ink.muted" data-testid="pos-rx-optional">
        <FileTextIcon size={16} />
        <Text textStyle="sm" flex="1">
          {t(`${K}rxNone`)}
        </Text>
        <Button size="xs" variant="outline" onClick={onAttach} data-testid="pos-attach-rx-optional">
          {t(`${K}pickRx`)}
          <Kbd size="sm" hideBelow="md">
            F5
          </Kbd>
        </Button>
      </Flex>
    );
  }
  return (
    <Stack gap="2" data-testid="pos-alerts">
      {rx?.patientAllergy && (
        <Alert.Root status="error" size="sm" data-testid="pos-allergy">
          <Alert.Indicator />
          <Alert.Title fontWeight="normal">{t(`${K}allergy`, { allergy: rx.patientAllergy })}</Alert.Title>
        </Alert.Root>
      )}
      {rxAttached ? (
        <Alert.Root status="info" size="sm" alignItems="center" data-testid="pos-rx-attached">
          <Alert.Indicator>
            <FileTextIcon />
          </Alert.Indicator>
          <Alert.Title fontWeight="normal" flex="1">
            {rx ? t(`${K}rxAttached`, { no: rx.rxNo, doctor: rx.issuerName }) : t(`${K}rxAttachedShort`)}
          </Alert.Title>
          <Button size="xs" variant="ghost" onClick={onDetach} data-testid="pos-detach-rx">
            {t(`${K}rxDetach`)}
          </Button>
        </Alert.Root>
      ) : (
        <Alert.Root status="warning" size="sm" alignItems="center" data-testid="pos-rx-needed">
          <Alert.Indicator>
            <FileTextIcon />
          </Alert.Indicator>
          <Alert.Title fontWeight="normal" flex="1">
            {t(`${K}rxMissing`, { count: rxMissing })}
          </Alert.Title>
          <Button size="xs" variant="plain" color="brand.fg" fontWeight="semibold" onClick={onAttach} data-testid="pos-attach-rx">
            {t(`${K}rxAttach`)}
          </Button>
        </Alert.Root>
      )}
    </Stack>
  );
}

export interface StepperProps {
  value: number;
  max?: number;
  onChange(value: number): void;
  name: string;
  testId: string;
}

// Stepper is a line's quantity: minus, the number (typed or stepped), plus.
// Under one removes the line.
export function Stepper({ value, max, onChange, name, testId }: StepperProps) {
  const { t } = useTranslation();
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const n = Number.parseInt(text, 10);
    if (Number.isFinite(n) && n !== value) onChange(max !== undefined ? Math.min(n, max) : n);
    else setText(String(value));
  };
  return (
    <Group attached>
      <IconButton size="sm" variant="outline" aria-label={t(`${K}less`, { name })} onClick={() => onChange(value - 1)} data-testid={`${testId}-less`}>
        <MinusIcon />
      </IconButton>
      <Input
        size="sm"
        w="12"
        textAlign="center"
        inputMode="numeric"
        value={text}
        aria-label={t(`${K}qty`, { name })}
        onChange={(e) => setText(e.target.value.replace(/\D/g, ""))}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
        }}
        fontVariantNumeric="tabular-nums"
        data-testid={`${testId}-qty`}
      />
      <IconButton
        size="sm"
        variant="outline"
        aria-label={t(`${K}more`, { name })}
        disabled={max !== undefined && value >= max}
        onClick={() => onChange(value + 1)}
        data-testid={`${testId}-more`}
      >
        <PlusIcon />
      </IconButton>
    </Group>
  );
}

// LineDiscount: a line's own discount (Rp or %), or back to the product's
// automatic discount.
function LineDiscount({ item, name, onSet, onClear }: { item: SaleItem; name: string; onSet(type: DiscountType, v: number): void; onClear(): void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<DiscountType>("FIXED");
  const [value, setValue] = useState<number | null>(null);
  useEffect(() => {
    if (!open) return;
    const ty = (item.discountType || "FIXED") as DiscountType;
    setType(ty);
    setValue(item.discountManual ? discountFromWire(ty, Number(item.discountValue)) || null : null);
  }, [open, item.discountType, item.discountValue, item.discountManual]);
  return (
    <Popover.Root open={open} onOpenChange={({ open: o }) => setOpen(o)} positioning={{ placement: "bottom-end" }}>
      <Popover.Trigger asChild>
        <IconButton size="xs" variant="ghost" color={item.lineDiscount > 0n ? "green.fg" : "ink.muted"} aria-label={t(`${K}lineDiscount`, { name })}>
          <PercentIcon />
        </IconButton>
      </Popover.Trigger>
      <Portal>
        <Popover.Positioner>
          <Popover.Content w="64">
            <Popover.Body>
              <Stack gap="2">
                <Text textStyle="sm" fontWeight="semibold">
                  {t(`${K}lineDiscountTitle`)}
                </Text>
                <Group attached>
                  {(["FIXED", "PERCENT"] as const).map((v) => (
                    <Button key={v} size="xs" variant={type === v ? "subtle" : "outline"} colorPalette={type === v ? "brand" : "gray"} onClick={() => setType(v)}>
                      {v === "FIXED" ? "Rp" : "%"}
                    </Button>
                  ))}
                </Group>
                <MoneyInput size="sm" value={value} onValueChange={({ value: v }) => setValue(v)} aria-label={t(`${K}lineDiscountTitle`)} />
                <Flex gap="2" justify="flex-end">
                  {item.discountManual && (
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => {
                        onClear();
                        setOpen(false);
                      }}
                    >
                      {t(`${K}lineDiscountAuto`)}
                    </Button>
                  )}
                  <Button
                    size="xs"
                    colorPalette="brand"
                    onClick={() => {
                      onSet(type, Math.min(value ?? 0, type === "PERCENT" ? 100 : Number.MAX_SAFE_INTEGER));
                      setOpen(false);
                    }}
                  >
                    {t(`${K}apply`)}
                  </Button>
                </Flex>
              </Stack>
            </Popover.Body>
          </Popover.Content>
        </Popover.Positioner>
      </Portal>
    </Popover.Root>
  );
}

export interface CartLineProps {
  item: SaleItem;
  product: Product | undefined;
  rxMissing: boolean;
  onQty(qty: number): void;
  onUnit(unitId: string): void;
  onDiscount(type: DiscountType, v: number): void;
  onClearDiscount(): void;
  // Menu options (card R6): opens the pack's options dialog on this line
  // ("Ubah"); absent where the pack has none.
  onEditOptions?: () => void;
}

// LineOptions: under a line's name, the options picked ("Level 3 · Telur
// ceplok +Rp 4.000") and the kitchen note.
function LineOptions({ item, sku }: { item: SaleItem; sku: string }) {
  const { t } = useTranslation();
  const lang = useLang();
  if (item.options.length === 0 && !item.note) return null;
  return (
    <Box mt="0.5">
      {item.options.length > 0 && (
        <Text textStyle="xs" color="ink.muted" data-testid={`line-options-${sku}`}>
          {item.options.map((o) => (o.priceDelta > 0n ? `${o.name} +${money(o.priceDelta, lang)}` : o.name)).join(" · ")}
        </Text>
      )}
      {item.note && (
        <Text textStyle="xs" color="orange.fg" data-testid={`line-note-${sku}`}>
          {t(`${K}lineNote`, { note: item.note })}
        </Text>
      )}
    </Box>
  );
}

// CartLineRow is one line: the name and line total, the quantity stepper,
// the unit (a menu when the product sells in several), the price each, the
// discount and bulk price applied, "perlu resep" while the prescription is
// missing, the bulk hint in green, the discount and remove buttons.
export function CartLineRow({ item, product, rxMissing, onQty, onUnit, onDiscount, onClearDiscount, onEditOptions }: CartLineProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const units = product?.units.filter((u) => u.sellable && u.active) ?? [];
  const hint = product ? nudge(item, product.priceTiers) : null;
  const price = linePrice(item);
  const sku = product?.sku ?? item.productId;
  // cart changes answer without names (the server fills them on reads); the
  // catalog has them
  const name = item.productName || product?.name || "…";
  return (
    <Box py="3" borderBottomWidth="1px" borderColor="border" data-testid={`line-${sku}`}>
      <Flex justify="space-between" gap="3">
        <Box minW="0">
          <Text fontWeight="semibold">{name}</Text>
          <LineOptions item={item} sku={sku} />
        </Box>
        <Text fontWeight="semibold" fontVariantNumeric="tabular-nums" data-testid={`line-total-${sku}`}>
          {money(item.lineTotal, lang)}
        </Text>
      </Flex>
      <Flex align="center" gap="2" mt="2" wrap="wrap">
        <Stepper value={item.qty} onChange={onQty} name={name} testId={`step-${sku}`} />
        {units.length > 1 ? (
          <Menu.Root>
            <Menu.Trigger asChild>
              <Button size="xs" variant="outline" aria-label={t(`${K}unitOf`, { name })}>
                {cap(item.unitName)}
                <ChevronDownIcon />
              </Button>
            </Menu.Trigger>
            <Portal>
              <Menu.Positioner>
                <Menu.Content>
                  <Menu.RadioItemGroup value={item.productUnitId} onValueChange={({ value }) => onUnit(value)}>
                    {units.map((u) => (
                      <Menu.RadioItem key={u.id} value={u.id}>
                        {cap(u.name)} · {money(u.sellPrice, lang)}
                        <Menu.ItemIndicator />
                      </Menu.RadioItem>
                    ))}
                  </Menu.RadioItemGroup>
                </Menu.Content>
              </Menu.Positioner>
            </Portal>
          </Menu.Root>
        ) : null}
        <Text textStyle="xs" color="ink.muted" fontVariantNumeric="tabular-nums">
          {price.struck !== null && (
            <chakra.s me="1" color="ink.muted" data-testid={`line-struck-${sku}`}>
              {money(price.struck, lang)}
            </chakra.s>
          )}
          {t(`${K}each`, { unit: cap(item.unitName), price: money(item.unitPriceSnapshot, lang) })}
        </Text>
        {onEditOptions && (
          <Button size="xs" variant="plain" color="brand.fg" px="0" onClick={onEditOptions} aria-label={t(`${K}editOptionsOf`, { name })} data-testid={`line-edit-${sku}`}>
            <PencilIcon />
            {t(`${K}editOptions`)}
          </Button>
        )}
        {item.tierMinQty > 0 && (
          <Badge colorPalette="green" variant="subtle" size="sm">
            {t(`${K}bulkApplied`)}
          </Badge>
        )}
        {price.promo && (
          <Badge colorPalette="purple" variant="subtle" size="sm" data-testid={`line-promo-${sku}`}>
            {t(`${K}promo`)}
          </Badge>
        )}
        {item.lineDiscount > 0n && (
          <Text textStyle="xs" color="green.fg">
            {MINUS} {money(item.lineDiscount, lang)}
          </Text>
        )}
        {rxMissing && (
          <Badge colorPalette="orange" variant="subtle" size="sm">
            {t(`${K}rxNeeded`)}
          </Badge>
        )}
        {hint && (
          <Text textStyle="xs" color="green.fg" data-testid={`nudge-${sku}`}>
            {t(`${K}nudge`, { n: hint.more, price: money(hint.price, lang), unit: item.unitName })}
          </Text>
        )}
        <Flex ms="auto" gap="0.5">
          <LineDiscount item={item} name={name} onSet={onDiscount} onClear={onClearDiscount} />
          <IconButton size="xs" variant="ghost" color="ink.muted" aria-label={t(`${K}remove`, { name })} onClick={() => onQty(0)} data-testid={`remove-${sku}`}>
            <icons.delete />
          </IconButton>
        </Flex>
      </Flex>
    </Box>
  );
}

export interface TotalLine {
  id: string;
  label: string;
  value: string;
  tone?: "muted" | "total" | "good" | "warn";
}

// Totals: subtotal and discount small and muted, the total big and bold.
export function Totals({ lines }: { lines: readonly TotalLine[] }) {
  return (
    <Stack gap="1.5" data-testid="totals">
      {lines.map((l) => (
        <Flex key={l.id} justify="space-between" align="baseline" gap="3" pt={l.tone === "total" ? "1" : undefined} data-testid={`total-${l.id}`}>
          <Text textStyle="sm" fontWeight={l.tone === "total" ? "bold" : "normal"} color={l.tone === "total" ? "ink" : "ink.muted"}>
            {l.label}
          </Text>
          <Text
            textStyle={l.tone === "total" ? "3xl" : "sm"}
            fontWeight={l.tone === "total" ? "bold" : l.tone === "good" || l.tone === "warn" ? "semibold" : "normal"}
            color={l.tone === "good" ? "green.fg" : l.tone === "warn" ? "orange.fg" : l.tone === "total" ? "ink" : "ink.muted"}
            fontVariantNumeric="tabular-nums"
          >
            {l.value}
          </Text>
        </Flex>
      ))}
    </Stack>
  );
}
