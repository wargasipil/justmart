import { AspectRatio, Badge, Box, chakra, Circle, Flex, IconButton, Image, Menu, Portal, SimpleGrid, Stack, Text } from "@chakra-ui/react";
import { EmptyState, QuickFilter, SearchInput } from "@wargasipil/san-ui-kit";
import { CakeSliceIcon, CoffeeIcon, CookieIcon, CupSodaIcon, EllipsisVerticalIcon, PackageIcon, SearchIcon, UtensilsIcon } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { Ref } from "react";
import { useTranslation } from "react-i18next";

import type { Product } from "@gen/inventory_iface/v1/product_pb";

import { useProductThumb } from "../../../../core/routes/categories/queries";
import { useLang } from "../../../../core/routes/suppliers/format";
import { money } from "../../../../core/routes/pos/words";
import type { Chip, TileState } from "../model";
import { useSetSoldOut } from "../queries";
import { KR } from "../useKasir";

// The tile colours, one per chip (category) in the chip row's order; the
// kit's palettes, solid enough for white glyphs in both colour modes.
const TILE = ["orange.600", "orange.700", "teal.700", "red.700", "purple.600", "blue.600", "pink.600", "green.700", "cyan.700", "yellow.700"];

// iconOf: a glyph for a dish without a picture, from its category's name.
function iconOf(category: string): LucideIcon {
  const c = category.toLowerCase();
  if (/kopi|coffee|espresso|latte/.test(c) && !/non/.test(c)) return CoffeeIcon;
  if (/minum|drink|teh|tea|jus|juice|non|soda|es /.test(c)) return CupSodaIcon;
  if (/camil|snack|roti|bread|kue|cookie|gorengan/.test(c)) return CookieIcon;
  if (/dessert|cake|manis|sweet/.test(c)) return CakeSliceIcon;
  if (/paket|bundle|combo/.test(c)) return PackageIcon;
  return UtensilsIcon;
}

interface TileProps {
  product: Product;
  state: TileState;
  inBill: number;
  colour: string;
  category: string;
  onAdd(): void;
  compact?: boolean;
}

// MenuTile: one dish, the picture (or its category's colour and glyph), the
// name, the price and "ada pilihan"; Habis greys it, "Sisa 3" warns, the
// blue count says how many are in the bill. The "..." menu marks it Habis or
// available again (any till role).
function MenuTile({ product: p, state, inBill, colour, category, onAdd, compact }: TileProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const thumb = useProductThumb(p.id, p.imageUpdatedAt);
  const soldOut = useSetSoldOut();
  const off = state.kind === "soldOut" || state.kind === "notNow";
  const Icon = iconOf(category);
  const badge =
    state.kind === "soldOut" ? (
      <Badge colorPalette="red" variant="solid" size="sm">
        {t(`${KR}soldOut`)}
      </Badge>
    ) : state.kind === "notNow" ? (
      <Badge colorPalette="gray" variant="solid" size="sm">
        {t(`${KR}notNowBadge`)}
      </Badge>
    ) : state.kind === "few" ? (
      <Badge colorPalette="yellow" variant="solid" size="sm">
        {t(`${KR}left`, { n: state.left })}
      </Badge>
    ) : state.kind === "short" ? (
      <Badge colorPalette="orange" variant="solid" size="sm">
        {t(`${KR}short`)}
      </Badge>
    ) : null;
  return (
    <Box
      position="relative"
      bg="surface"
      borderWidth="1px"
      borderColor="border"
      rounded="lg"
      overflow="hidden"
      opacity={off ? 0.6 : 1}
      _hover={off ? undefined : { borderColor: "brand.solid", shadow: "sm" }}
      data-testid={`tile-${p.sku}`}
      data-state={state.kind}
    >
      <chakra.button type="button" display="block" w="full" textAlign="start" onClick={onAdd} aria-label={t(`${KR}addOne`, { name: p.name })} cursor={off ? "not-allowed" : "pointer"}>
        <AspectRatio ratio={compact ? 2 : 2.4}>
          <Flex bg={off ? "gray.400" : colour} color="white" align="center" justify="center" filter={off ? "grayscale(1)" : undefined}>
            {thumb.data ? <Image src={thumb.data} alt="" objectFit="cover" w="full" h="full" /> : <Icon size={compact ? 24 : 28} strokeWidth={1.75} />}
          </Flex>
        </AspectRatio>
        <Stack gap="0" px="3" pt="2" pb="2.5" pe="8">
          <Text fontWeight="semibold" textStyle="sm" lineClamp={1} color={off ? "ink.muted" : "ink"}>
            {p.name}
          </Text>
          <Text textStyle="sm" color={off ? "ink.muted" : "ink"} fontVariantNumeric="tabular-nums">
            {money(p.unitPrice, lang)}
          </Text>
          {p.optionGroups > 0 && (
            <Text textStyle="xs" color="ink.muted">
              {t("v2.pos.hasOptions")}
            </Text>
          )}
        </Stack>
      </chakra.button>
      {badge && (
        <Box position="absolute" top="2" insetStart="2" pointerEvents="none" data-testid={`tile-badge-${p.sku}`}>
          {badge}
        </Box>
      )}
      {inBill > 0 && (
        <Circle position="absolute" top="2" insetEnd="2" size="6" bg="brand.solid" color="white" borderWidth="2px" borderColor="white" textStyle="xs" fontWeight="bold" pointerEvents="none" data-testid={`tile-count-${p.sku}`}>
          {inBill}
        </Circle>
      )}
      <Box position="absolute" bottom="1.5" insetEnd="1">
        <Menu.Root positioning={{ placement: "bottom-end" }}>
          <Menu.Trigger asChild>
            <IconButton size="xs" variant="ghost" aria-label={t(`${KR}tileMenu`, { name: p.name })} data-testid={`tile-menu-${p.sku}`}>
              <EllipsisVerticalIcon />
            </IconButton>
          </Menu.Trigger>
          <Portal>
            <Menu.Positioner>
              <Menu.Content minW="44">
                <Menu.Item
                  value="soldOut"
                  disabled={soldOut.isPending}
                  onClick={() => soldOut.mutate({ productId: p.id, soldOut: !p.soldOut })}
                  data-testid={`tile-soldout-${p.sku}`}
                >
                  {t(p.soldOut ? `${KR}markAvailable` : `${KR}markSoldOut`)}
                </Menu.Item>
              </Menu.Content>
            </Menu.Positioner>
          </Portal>
        </Menu.Root>
      </Box>
    </Box>
  );
}

export interface MenuGridProps {
  chips: readonly Chip[];
  chip: string;
  onChip(v: string): void;
  query: string;
  onQuery(v: string): void;
  onEnter(): void;
  products: readonly Product[];
  stateOf(id: string): TileState;
  counts: ReadonlyMap<string, number>;
  colourOf(categoryId: string): number;
  categoryName(categoryId: string): string;
  onAdd(id: string): void;
  inputRef?: Ref<HTMLInputElement>;
  loading: boolean;
  compact?: boolean;
}

// MenuGrid is the left side of the Kasir resto: the search (F2), the
// category chips with their counts and the photo grid.
export function MenuGrid(p: MenuGridProps) {
  const { t } = useTranslation();
  return (
    <Stack gap={p.compact ? "3" : "4"} minH="0">
      <SearchInput
        ref={p.inputRef}
        size={p.compact ? "md" : "lg"}
        value={p.query}
        onValueChange={({ value }) => p.onQuery(value)}
        placeholder={t(`${KR}search`)}
        aria-label={t(`${KR}search`)}
        onKeyDown={(e) => {
          if (e.key === "Enter") p.onEnter();
        }}
        data-testid="pos-search"
      />
      <QuickFilter
        label={t(`${KR}categories`)}
        items={p.chips.map((c) => ({ value: c.value, label: c.label, count: c.count }))}
        value={p.chip}
        onValueChange={({ value }) => p.onChip(value)}
        phone="chips"
        data-testid="kasir-chips"
      />
      {!p.loading && p.products.length === 0 ? (
        <EmptyState.Root size="sm" data-testid="kasir-empty">
          <EmptyState.Indicator>
            <SearchIcon />
          </EmptyState.Indicator>
          <EmptyState.Title>{t(p.query ? `${KR}noMatch` : `${KR}noMenu`)}</EmptyState.Title>
        </EmptyState.Root>
      ) : (
        <SimpleGrid columns={p.compact ? 2 : { md: 3, lg: 4 }} gap="3" data-testid="kasir-grid">
          {p.products.map((x) => (
            <MenuTile
              key={x.id}
              product={x}
              state={p.stateOf(x.id)}
              inBill={p.counts.get(x.id) ?? 0}
              colour={TILE[p.colourOf(x.categoryId) % TILE.length]!}
              category={p.categoryName(x.categoryId)}
              onAdd={() => p.onAdd(x.id)}
              compact={p.compact}
            />
          ))}
        </SimpleGrid>
      )}
    </Stack>
  );
}
