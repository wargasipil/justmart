import { Badge, Box, Button, chakra, Flex, HStack, IconButton, Input, InputGroup, Kbd, Switch, Text } from "@chakra-ui/react";
import { SearchInput } from "@wargasipil/san-ui-kit";
import { LockIcon, PlusIcon, ScanBarcodeIcon, XIcon } from "lucide-react";
import { type KeyboardEvent, type ReactNode, type Ref, useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { usePack } from "../../../pack/active";
import { ProductThumb } from "../../products/parts/ProductThumb";
import { useLang } from "../../suppliers/format";
import type { UnitRow } from "../model/cart";
import { cap, K, money } from "../words";

export interface SearchProps {
  query: string;
  onQuery(q: string): void;
  rows: readonly UnitRow[];
  // onEnter: Enter in the box (scan or the lit row); the page decides.
  onEnter(lit: UnitRow | undefined): void;
  onAdd(row: UnitRow): void;
  showOutOfStock: boolean;
  onShowOutOfStock(v: boolean): void;
  // needsRx: the row is prescription-only and no prescription is attached.
  needsRx(row: UnitRow): boolean;
  // hiddenOutOfStock: matching products left out because they have no stock
  // here (only while out-of-stock rows are hidden).
  hiddenOutOfStock: number;
  loading: boolean;
}

// NoRows is the empty list: no match, nothing to sell yet, or (the usual
// surprise) the product exists but is hidden because it is out of stock
// here, with the switch that shows it.
function NoRows(p: Pick<SearchProps, "query" | "showOutOfStock" | "onShowOutOfStock" | "hiddenOutOfStock">) {
  const { t } = useTranslation();
  const q = p.query.trim();
  if (!p.showOutOfStock && p.hiddenOutOfStock > 0) {
    return (
      <Box mt="4" data-testid="pos-hidden-oos">
        <Text color="ink.muted">{t(`${K}hiddenOos`, { count: p.hiddenOutOfStock })}</Text>
        <Button mt="2" size="sm" variant="outline" onClick={() => p.onShowOutOfStock(true)} data-testid="pos-show-oos">
          {t(`${K}showOutOfStock`)}
        </Button>
      </Box>
    );
  }
  return (
    <Text mt="4" color="ink.muted" data-testid="pos-no-match">
      {q ? t(`${K}noMatch`, { q }) : t(`${K}noProducts`)}
    </Text>
  );
}

// RowThumb is the product's picture (THUMB rendition; none = no request), the
// fastest thing a cashier matches a list row by.
function RowThumb({ r }: { r: UnitRow }) {
  const pharmacy = usePack().features.prescriptions;
  return <ProductThumb productId={r.product.id} version={Number(r.product.imageUpdatedAt)} pharmacy={pharmacy} size="10" />;
}

// BulkHint: the unit's first cheaper bulk rung ("≥ 24 botol: Rp 3.700").
function BulkHint({ r }: { r: UnitRow }) {
  const { t } = useTranslation();
  const lang = useLang();
  if (!r.bulk) return null;
  return (
    <Text textStyle="xs" color="green.fg" fontVariantNumeric="tabular-nums" whiteSpace="nowrap" data-testid={`bulk-${r.product.sku}-${r.unit.name}`}>
      {t(`${K}bulk`, { min: r.bulk.minQty, unit: r.unit.name, price: money(r.bulk.price, lang) })}
    </Text>
  );
}

// rowMeta: "SKU · Strip · stok 40".
function useRowMeta() {
  const { t } = useTranslation();
  return (r: UnitRow) =>
    [
      r.product.sku,
      cap(r.unit.name),
      r.recipe ? t(`${K}fromRecipe`) : t(`${K}stock`, { n: r.available }),
      // a dish with menu options (card R6) opens the options dialog
      r.product.optionGroups > 0 ? t(`${K}hasOptions`) : "",
    ]
      .filter(Boolean)
      .join(" · ");
}

// ExpiredHint: the stock held back because its lots expired ("4 kedaluwarsa"),
// on a line of its own so a narrow row never cuts it off.
function ExpiredHint({ r }: { r: UnitRow }) {
  const { t } = useTranslation();
  if (r.expired <= 0) return null;
  return (
    <Text textStyle="xs" color="red.fg" whiteSpace="nowrap" data-testid={`expired-${r.product.sku}-${r.unit.name}`}>
      {t(`${K}expiredStock`, { n: r.expired })}
    </Text>
  );
}

// RxBadge marks a prescription-only product, only where the pack sells on
// prescription (a flag left on a product in a shop means nothing there).
function RxBadge({ locked }: { locked: boolean }) {
  const { t } = useTranslation();
  if (!usePack().features.prescriptions) return null;
  return (
    <Badge colorPalette="orange" variant="subtle" size="sm">
      {locked && <LockIcon />}
      {locked ? t(`${K}rxNeeded`) : t(`${K}rxShort`)}
    </Badge>
  );
}

// ProductSearch is the cashier's big search box (F2) with its list on
// desktop: name or SKU, the arrow keys move through the list, Enter adds the
// lit one, a scanned SKU (exact code + Enter) goes straight into the cart.
// Products with no stock here stay listed dimmed unless hidden.
export function ProductSearch({ inputRef, ...p }: SearchProps & { inputRef?: Ref<HTMLInputElement> }) {
  const { t } = useTranslation();
  const lang = useLang();
  const meta = useRowMeta();
  const [at, setAt] = useState(0);
  const base = useId();
  const lit = p.rows[Math.min(at, p.rows.length - 1)];

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setAt((i) => (p.rows.length ? (i + step + p.rows.length) % p.rows.length : 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      p.onEnter(lit);
    } else if (e.key === "Escape" && p.query) {
      e.stopPropagation();
      p.onQuery("");
      setAt(0);
    }
  };

  return (
    <Box>
      <InputGroup startElement={<ScanBarcodeIcon />} endElement={<Kbd size="sm">F2</Kbd>} css={{ "--input-height": "sizes.14" }}>
        <Input
          ref={inputRef}
          size="xl"
          value={p.query}
          onChange={(e) => {
            p.onQuery(e.target.value);
            setAt(0);
          }}
          onKeyDown={onKeyDown}
          placeholder={t(`${K}search`)}
          aria-label={t(`${K}searchLabel`)}
          role="combobox"
          aria-expanded={p.rows.length > 0}
          aria-controls={`${base}-list`}
          aria-activedescendant={lit ? `${base}-${lit.unit.id}` : undefined}
          borderWidth="2px"
          borderColor="brand.solid"
          bg="surface"
          autoComplete="off"
          autoFocus
          data-testid="pos-search"
        />
      </InputGroup>
      <Flex justify="space-between" align="center" mt="3" mb="2" gap="3">
        <Text textStyle="xs" fontWeight="semibold" color="ink.muted" textTransform="uppercase">
          {p.query.trim() ? t(`${K}results`) : t(`${K}catalog`)}
        </Text>
        <Switch.Root size="sm" checked={p.showOutOfStock} onCheckedChange={({ checked }) => p.onShowOutOfStock(checked)}>
          <Switch.HiddenInput />
          <Switch.Control />
          <Switch.Label textStyle="xs" color="ink.muted">
            {t(`${K}showOutOfStock`)}
          </Switch.Label>
        </Switch.Root>
      </Flex>
      {!p.loading && p.rows.length === 0 ? (
        <NoRows {...p} />
      ) : (
        <chakra.ul
          id={`${base}-list`}
          role="listbox"
          aria-label={t(`${K}results`)}
          borderWidth="1px"
          borderColor="border"
          rounded="lg"
          overflow="hidden"
          bg="surface"
          data-testid="pos-results"
        >
          {p.rows.map((r, i) => {
            const active = r === lit;
            const empty = r.available < 1;
            const locked = p.needsRx(r);
            return (
              <chakra.li
                key={r.unit.id}
                id={`${base}-${r.unit.id}`}
                role="option"
                aria-selected={active}
                aria-disabled={empty || undefined}
                display="flex"
                alignItems="center"
                gap="3"
                px="3"
                py="2.5"
                cursor="pointer"
                opacity={empty || locked ? 0.6 : 1}
                bg={active ? "brand.subtle" : "surface"}
                _hover={{ bg: active ? "brand.subtle" : "gray.subtle" }}
                borderBottomWidth="1px"
                borderColor="border"
                _last={{ borderBottomWidth: "0" }}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => p.onAdd(r)}
                onMouseEnter={() => setAt(i)}
                data-testid={`result-${r.product.sku}-${r.unit.name}`}
              >
                <RowThumb r={r} />
                <chakra.span flex="1" minW="0">
                  <HStack gap="2">
                    <Text fontWeight="semibold" truncate>
                      {r.product.name}
                    </Text>
                    {r.product.prescriptionRequired && <RxBadge locked={locked} />}
                  </HStack>
                  <Text textStyle="xs" color={empty ? "red.fg" : "ink.muted"} truncate>
                    {meta(r)}
                  </Text>
                  <ExpiredHint r={r} />
                </chakra.span>
                <chakra.span textAlign="end" flexShrink={0}>
                  <Text fontWeight="bold" fontVariantNumeric="tabular-nums">
                    {money(r.unit.sellPrice, lang)}
                  </Text>
                  <BulkHint r={r} />
                </chakra.span>
              </chakra.li>
            );
          })}
        </chakra.ul>
      )}
      <Text textStyle="xs" color="ink.muted" mt="2">
        {t(`${K}searchHint`)}
      </Text>
    </Box>
  );
}

// PhoneSearch is the cashier on a phone above its cart bar: a top bar with
// close (leave), "Kasir" and the warehouse, the search box full width, and
// the results each with its + button.
export function PhoneSearch({ warehouse, shift, printer, onExit, ...p }: SearchProps & { warehouse: ReactNode; shift?: ReactNode; printer?: ReactNode; onExit(): void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const meta = useRowMeta();
  return (
    <>
      <Flex as="header" align="center" gap="2" px="2" h="12" bg="surface" borderBottomWidth="1px" borderColor="border" position="sticky" top="0" zIndex="docked">
        <IconButton variant="ghost" aria-label={t(`${K}exit`)} onClick={onExit} data-testid="pos-exit">
          <XIcon />
        </IconButton>
        <Text as="h1" fontWeight="bold">
          {t(`${K}title`)}
        </Text>
        <HStack ms="auto" me="2" gap="1.5" minW="0">
          {shift}
          {warehouse}
        </HStack>
      </Flex>
      <Box p="3">
        <HStack gap="2">
        <SearchInput
          size="lg"
          w="full"
          flex="1"
          value={p.query}
          onValueChange={({ value }) => p.onQuery(value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              p.onEnter(p.rows[0]);
            }
          }}
          placeholder={t(`${K}search`)}
          aria-label={t(`${K}searchLabel`)}
          data-testid="pos-search"
        />
        {printer}
        </HStack>
        {!p.loading && p.rows.length === 0 && (p.query.trim() || p.hiddenOutOfStock > 0) && <NoRows {...p} />}
        <chakra.ul mt="3" bg="surface" borderWidth="1px" borderColor="border" rounded="lg" overflow="hidden" data-testid="pos-results" hidden={p.rows.length === 0}>
          {p.rows.map((r) => {
            const empty = r.available < 1;
            const locked = p.needsRx(r);
            return (
              <Flex as="li" key={r.unit.id} align="center" gap="3" px="3" py="2.5" borderBottomWidth="1px" borderColor="border" _last={{ borderBottomWidth: "0" }} opacity={empty || locked ? 0.6 : 1}>
                <RowThumb r={r} />
                <Box flex="1" minW="0">
                  <HStack gap="2">
                    <Text fontWeight="semibold" textStyle="sm" truncate>
                      {r.product.name}
                    </Text>
                    {r.product.prescriptionRequired && <RxBadge locked={locked} />}
                  </HStack>
                  <Text textStyle="xs" color={empty ? "red.fg" : "ink.muted"} truncate>
                    {meta(r)}
                  </Text>
                  <ExpiredHint r={r} />
                  <BulkHint r={r} />
                </Box>
                <Text fontWeight="bold" textStyle="sm" fontVariantNumeric="tabular-nums" flexShrink={0}>
                  {money(r.unit.sellPrice, lang)}
                </Text>
                <IconButton
                  size="md"
                  variant="subtle"
                  colorPalette="brand"
                  aria-label={t(`${K}add`, { name: `${r.product.name} (${r.unit.name})` })}
                  onClick={() => p.onAdd(r)}
                  data-testid={`add-${r.product.sku}-${r.unit.name}`}
                >
                  <PlusIcon />
                </IconButton>
              </Flex>
            );
          })}
        </chakra.ul>
      </Box>
    </>
  );
}
