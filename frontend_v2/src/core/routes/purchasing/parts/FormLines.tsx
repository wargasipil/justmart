import { Box, Button, chakra, Field, Flex, Grid, HStack, IconButton, Input, NativeSelect, Stack, Text } from "@chakra-ui/react";
import { FormPage, icons, MoneyInput, notify, SearchInput } from "@wargasipil/san-ui-kit";
import { SparklesIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { type TFunction } from "i18next";
import { useTranslation } from "react-i18next";

import type { Product } from "@gen/inventory_iface/v1/product_pb";

import {
  type Agreed,
  DISCOUNT_MODES,
  type DiscountMode,
  type FormLine,
  lineBaseCost,
  lineNet,
  type LineErrors,
  overAgreed,
  type PoErrors,
} from "../model/lines";
import { useAddMaker, useMakerNames, useMakerSearch, useProductSearch } from "../queries";
import { K, money, num, useLang } from "../words";

// LineSearch adds lines (kit LineSearch): type a name or SKU, or scan a
// barcode; up to eight products from the server (with their stock in the
// destination warehouse) show under the box, and Enter (a scanner ends with
// it) adds the first one.
export function LineSearch({ warehouseId, onAdd }: { warehouseId: string; onAdd(p: Product): void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const h = setTimeout(() => setQuery(text.trim()), 200);
    return () => clearTimeout(h);
  }, [text]);
  const search = useProductSearch(query, warehouseId);
  const found = (search.data ?? []).filter((p) => p.active);
  const add = (p: Product) => {
    onAdd(p);
    setText("");
    setQuery("");
  };
  // Enter before the server answered (a scanner types fast): search the full
  // code now and add its first match when the answer arrives.
  const [pending, setPending] = useState(false);
  useEffect(() => {
    if (!pending || search.isFetching || query !== text.trim()) return;
    setPending(false);
    if (found[0]) add(found[0]);
  }, [pending, search.isFetching, search.data, query]);

  return (
    <Stack gap="1.5" flex="1" minW="0">
      <SearchInput
        w="full"
        value={text}
        onValueChange={({ value }) => setText(value)}
        placeholder={t(`${K}form.addSearch`)}
        aria-label={t(`${K}form.addSearch`)}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          if (text.trim() === query && !search.isFetching) {
            if (found[0]) add(found[0]);
            return;
          }
          setQuery(text.trim());
          setPending(true);
        }}
        data-testid="po-line-search"
      />
      {query !== "" && (
        <chakra.ul listStyleType="none" m="0" p="1" borderWidth="1px" borderColor="border" rounded="md" data-testid="po-line-results">
          {found.length === 0 && (
            <chakra.li px="2" py="1.5" textStyle="sm" color="ink.muted">
              {search.isFetching ? t("common.loading") : t(`${K}form.noMatch`)}
            </chakra.li>
          )}
          {found.map((p) => (
            <chakra.li key={p.id}>
              <chakra.button
                type="button"
                display="flex"
                w="full"
                justifyContent="space-between"
                gap="3"
                px="2"
                py="1.5"
                rounded="sm"
                textStyle="sm"
                textAlign="start"
                _hover={{ bg: "bg.muted" }}
                onClick={() => add(p)}
              >
                <chakra.span color="ink" truncate>
                  {p.name}
                  <chakra.span color="ink.muted" fontFamily="mono" ms="2">
                    {p.sku}
                  </chakra.span>
                </chakra.span>
                <chakra.span color="ink.muted" whiteSpace="nowrap">
                  {t(`${K}form.stock`, { n: `${num(p.readyStock, lang)} ${p.unit}` })}
                </chakra.span>
              </chakra.button>
            </chakra.li>
          ))}
        </chakra.ul>
      )}
    </Stack>
  );
}

// MakerPicker is a line's pabrik: the product's approved makers as a short
// list (no typing), "not recorded", and "Pabrik lain..." that opens a server
// search. Naming a maker the product is not approved for also approves it
// (AddProductManufacturer, additive), as Justmart's restock form does.
function MakerPicker({ line, onChange }: { line: FormLine; onChange(change: Partial<FormLine>): void }) {
  const { t } = useTranslation();
  const [other, setOther] = useState(false);
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const h = setTimeout(() => setQuery(text.trim()), 250);
    return () => clearTimeout(h);
  }, [text]);
  const names = useMakerNames([...line.makers, line.manufacturerId]).data;
  const found = useMakerSearch(query).data ?? [];
  const addMaker = useAddMaker();
  const listed = [...new Set([...line.makers, ...(line.manufacturerId ? [line.manufacturerId] : [])])];
  const pick = (id: string, name: string) => {
    onChange({ manufacturerId: id, makers: line.makers.includes(id) ? line.makers : [...line.makers, id] });
    setOther(false);
    setText("");
    if (!line.makers.includes(id)) {
      addMaker.mutate(
        { productId: line.productId, manufacturerId: id },
        { onSuccess: () => notify(t("purchasing.manufacturerApproved", { product: `${line.name} (${name})` }), "success") },
      );
    }
  };
  const label = t(`${K}lineLabel`, { what: t(`${K}line.maker`), name: line.name });
  if (other) {
    return (
      <Stack gap="1" w="full">
        <HStack gap="2">
          <SearchInput size="sm" w="full" value={text} onValueChange={({ value }) => setText(value)} placeholder={t(`${K}form.makerSearch`)} aria-label={label} />
          <Button size="xs" variant="ghost" onClick={() => setOther(false)}>
            {t("common.cancel")}
          </Button>
        </HStack>
        {query !== "" && (
          <chakra.ul listStyleType="none" m="0" p="1" borderWidth="1px" borderColor="border" rounded="md">
            {found.length === 0 && (
              <chakra.li px="2" py="1" textStyle="sm" color="ink.muted">
                {t(`${K}form.noMatch`)}
              </chakra.li>
            )}
            {found.map((m) => (
              <chakra.li key={m.id}>
                <chakra.button type="button" w="full" textAlign="start" px="2" py="1" rounded="sm" textStyle="sm" _hover={{ bg: "bg.muted" }} onClick={() => pick(m.id, m.name)}>
                  {m.name} <chakra.span color="ink.muted" fontFamily="mono">{m.code}</chakra.span>
                </chakra.button>
              </chakra.li>
            ))}
          </chakra.ul>
        )}
      </Stack>
    );
  }
  return (
    <NativeSelect.Root size="sm">
      <NativeSelect.Field
        value={line.manufacturerId}
        aria-label={label}
        onChange={(e) => {
          if (e.target.value === "__other") setOther(true);
          else onChange({ manufacturerId: e.target.value });
        }}
      >
        <option value="">{t(`${K}form.makerNone`)}</option>
        {listed.map((id) => (
          <option key={id} value={id}>
            {names?.get(id)?.name ?? "…"}
          </option>
        ))}
        <option value="__other">{t("purchasing.otherManufacturer")}</option>
      </NativeSelect.Field>
      <NativeSelect.Indicator />
    </NativeSelect.Root>
  );
}

export const lineCols = {
  base: "1fr 1fr",
  md: "minmax(0, 2.4fr) minmax(5.5rem, 1fr) minmax(4.5rem, 0.8fr) minmax(7.5rem, 1.4fr) minmax(6.5rem, 1.1fr) minmax(7rem, 1.3fr) auto",
};

const MODE_WORD: Record<DiscountMode, string> = {
  FIXED: "purchasing.fixed",
  PERCENT: "purchasing.percent",
  FIXED_ITEM: "purchasing.fixedPerItem",
  PERCENT_ITEM: "purchasing.percentPerItem",
};

export interface LineRowProps {
  n: number;
  line: FormLine;
  errors: LineErrors;
  agreed: Agreed;
  // ppnRate: the order's PPN in percent, 0 when it is off (it is part of the
  // cost per base unit).
  ppnRate: number;
  onChange(change: Partial<FormLine>): void;
  onUnit(unitId: string): void;
  onRemove(): void;
}

// baseHead is the "Harga / satuan dasar" heading (with the PPN it includes).
export const baseHead = (t: TFunction, ppnRate: number) =>
  ppnRate > 0 ? t("purchasing.unitCostDerivedPpn", { rate: ppnRate }) : t("purchasing.unitCostDerived");

// LineRow is one product of the order (kit LineRow): its name with a hint
// under it (stock in the warehouse and what is already on order; red when the
// price is above the price agreed with this supplier, the price field red
// too), the unit, the quantity, the price per unit, what one base unit works
// out to (after the discount, PPN included when on: the cost the lot will
// carry), the line's total and a remove button; under it the pabrik and the
// line's discount.
export function LineRow({ n, line, errors, agreed, ppnRate, onChange, onUnit, onRemove }: LineRowProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const over = overAgreed(agreed, line);
  const base = lineBaseCost(line, ppnRate);
  const what = (k: string) => t(`${K}lineLabel`, { what: t(k), name: line.name });
  const pct = line.discountMode === "PERCENT" || line.discountMode === "PERCENT_ITEM";
  const hint = over !== null
    ? t(`${K}form.overAgreed`, { price: money(over, lang) })
    : t(`${K}form.hint`, { stock: `${num(line.stock, lang)} ${line.baseUnit}`, onOrder: num(line.onOrder, lang) });
  return (
    <Box py="3" borderBottomWidth="1px" borderColor="border" data-testid={`po-line-${n}`}>
      <Grid templateColumns={lineCols} gap="3" alignItems="center">
        <Box gridColumn={{ base: "1 / -1", md: "auto" }} minW="0">
          <Text truncate>{line.name}</Text>
          <Text textStyle="xs" color={over !== null ? "red.fg" : "ink.muted"} data-testid={over !== null ? `po-line-${n}-over` : undefined}>
            {hint}
          </Text>
        </Box>
        {line.units.length > 1 ? (
          <NativeSelect.Root size="sm">
            <NativeSelect.Field value={line.unitId} aria-label={what("purchasing.unit")} onChange={(e) => onUnit(e.target.value)} data-testid={`po-line-${n}-unit`}>
              {line.units.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.factor > 1 ? `${u.name} ×${u.factor}` : u.name}
                </option>
              ))}
            </NativeSelect.Field>
            <NativeSelect.Indicator />
          </NativeSelect.Root>
        ) : (
          <Text textStyle="sm">{line.units[0]?.name ?? line.baseUnit}</Text>
        )}
        <Field.Root invalid={errors.qty}>
          <Input
            size="sm"
            inputMode="numeric"
            value={line.qty}
            aria-label={what("purchasing.qty")}
            onChange={(e) => onChange({ qty: e.target.value.replace(/\D/g, "") })}
            data-testid={`po-line-${n}-qty`}
          />
          <Field.ErrorText>{t(`${K}form.qtyError`)}</Field.ErrorText>
        </Field.Root>
        <Field.Root invalid={errors.price || over !== null}>
          <MoneyInput size="sm" value={line.price} aria-label={what(`${K}line.price`)} onValueChange={({ value }) => onChange({ price: value })} data-testid={`po-line-${n}-price`} />
          {errors.price && <Field.ErrorText>{t(`${K}form.priceError`)}</Field.ErrorText>}
        </Field.Root>
        <Box textAlign={{ md: "end" }} minW="0" data-testid={`po-line-${n}-base`}>
          <Text hideFrom="md" textStyle="xs" color="ink.muted">
            {baseHead(t, ppnRate)}
          </Text>
          <Text textStyle="sm" color="ink.muted" fontVariantNumeric="tabular-nums">
            <chakra.span whiteSpace="nowrap">{base === null ? "—" : money(base, lang)}</chakra.span>
            {base !== null && line.baseUnit && (
              <chakra.span textStyle="xs" whiteSpace="nowrap">
                {" "}/ {line.baseUnit}
              </chakra.span>
            )}
          </Text>
        </Box>
        <Text textAlign="end" fontWeight="semibold" fontVariantNumeric="tabular-nums" whiteSpace="nowrap">
          {money(lineNet(line), lang)}
        </Text>
        <IconButton variant="ghost" size="sm" color="ink.muted" justifySelf="end" aria-label={t(`${K}form.remove`, { name: line.name })} onClick={onRemove} data-testid={`po-line-${n}-remove`}>
          <icons.delete />
        </IconButton>
      </Grid>
      <Flex gap="3" mt="2" wrap="wrap" align="flex-start">
        <Box flex={{ base: "1 1 100%", md: "0 1 16rem" }} minW="0">
          <Text textStyle="xs" color="ink.muted" mb="1">
            {t(`${K}line.maker`)}
          </Text>
          <MakerPicker line={line} onChange={onChange} />
        </Box>
        <Box flex={{ base: "1 1 100%", md: "0 1 20rem" }} minW="0">
          <Text textStyle="xs" color="ink.muted" mb="1">
            {t("purchasing.lineDiscount")}
          </Text>
          <Field.Root invalid={errors.discount}>
            <HStack gap="2">
              <NativeSelect.Root size="sm" w="44" flexShrink={0}>
                <NativeSelect.Field
                  value={line.discountMode}
                  aria-label={what("purchasing.discountType")}
                  onChange={(e) => onChange({ discountMode: e.target.value as DiscountMode })}
                >
                  {DISCOUNT_MODES.map((m) => (
                    <option key={m} value={m}>
                      {t(MODE_WORD[m])}
                    </option>
                  ))}
                </NativeSelect.Field>
                <NativeSelect.Indicator />
              </NativeSelect.Root>
              {pct ? (
                <Input
                  size="sm"
                  inputMode="decimal"
                  value={line.discount ?? ""}
                  placeholder="0"
                  aria-label={what("purchasing.lineDiscount")}
                  onChange={(e) => {
                    const v = e.target.value.replace(",", ".").replace(/[^\d.]/g, "");
                    onChange({ discount: v === "" ? null : Number(v) });
                  }}
                />
              ) : (
                <MoneyInput size="sm" value={line.discount} aria-label={what("purchasing.lineDiscount")} onValueChange={({ value }) => onChange({ discount: value })} />
              )}
            </HStack>
            <Field.ErrorText>{t(`${K}form.discountError`)}</Field.ErrorText>
          </Field.Root>
        </Box>
      </Flex>
    </Box>
  );
}

export interface LinesSectionProps {
  lines: FormLine[];
  errors: PoErrors;
  agreed: Agreed;
  warehouseId: string;
  ppnRate: number; // the order's PPN in percent, 0 when off
  suggestions: number; // products the restock suggestion would add
  onAdd(p: Product): void;
  onFill(): void;
  onLine(key: number, change: Partial<FormLine>): void;
  onUnit(key: number, unitId: string): void;
  onRemove(key: number): void;
}

const heads = (t: TFunction, ppnRate: number) => [
  t("purchasing.item"),
  t("purchasing.unit"),
  t("purchasing.qty"),
  t(`${K}line.price`),
  baseHead(t, ppnRate),
  t("purchasing.lineTotal"),
];

// LinesSection is "Produk · n" of the form: the search / scan box, "Isi dari
// saran restok" beside it, the lines, the subtotal under them.
export function LinesSection(p: LinesSectionProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const count =
    (p.errors.noLines ? 1 : 0) + Object.values(p.errors.lines).reduce((s, l) => s + (l.qty ? 1 : 0) + (l.price ? 1 : 0) + (l.discount ? 1 : 0), 0);
  return (
    <FormPage.Section id="lines" title={`${t(`${K}form.secLines`)} · ${p.lines.length}`} errors={count}>
      <Flex gap="3" align={{ base: "stretch", md: "flex-start" }} direction={{ base: "column-reverse", md: "row" }}>
        <LineSearch warehouseId={p.warehouseId} onAdd={p.onAdd} />
        <Button variant="outline" size="md" onClick={p.onFill} disabled={p.suggestions === 0} data-testid="po-fill-restock">
          <SparklesIcon />
          {t(`${K}form.fill`, { n: p.suggestions })}
        </Button>
      </Flex>
      {p.lines.length > 0 && (
        <Grid templateColumns={lineCols} gap="3" hideBelow="md" mt="4" pb="2" borderBottomWidth="1px" borderColor="border">
          {heads(t, p.ppnRate).map((h, i, all) => (
            <Text key={i} textStyle="xs" fontWeight="semibold" color="ink.muted" textTransform="uppercase" textAlign={i >= all.length - 2 ? "end" : "start"}>
              {h}
            </Text>
          ))}
        </Grid>
      )}
      {p.lines.map((l, i) => (
        <LineRow
          key={l.key}
          n={i + 1}
          line={l}
          errors={p.errors.lines[l.key] ?? {}}
          agreed={p.agreed}
          ppnRate={p.ppnRate}
          onChange={(c) => p.onLine(l.key, c)}
          onUnit={(u) => p.onUnit(l.key, u)}
          onRemove={() => p.onRemove(l.key)}
        />
      ))}
      {p.errors.noLines && (
        <Text textStyle="sm" color="red.fg" mt="3" data-testid="po-no-lines">
          {t(`${K}form.noLines`)}
        </Text>
      )}
      {p.lines.length > 0 && (
        <Flex justify="flex-end" align="baseline" gap="6" pt="3">
          <Text textStyle="sm" color="ink.muted">
            {t("purchasing.subtotal")}
          </Text>
          <Text textStyle="lg" fontWeight="bold" fontVariantNumeric="tabular-nums">
            {money(p.lines.reduce((s, l) => s + lineNet(l), 0), lang)}
          </Text>
        </Flex>
      )}
    </FormPage.Section>
  );
}
