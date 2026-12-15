import { chakra, Stack } from "@chakra-ui/react";
import { SearchInput } from "@wargasipil/san-ui-kit";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Product } from "@gen/inventory_iface/v1/product_pb";

import { num, useLang } from "../format";
import { useSourceProducts } from "../queries";

export interface ProductSearchProps {
  // from is the source warehouse; null before it is chosen.
  from: string | null;
  // taken are the product ids already on the form.
  taken: readonly string[];
  onAdd(p: Product): void;
}

// ProductSearch adds lines to the transfer form (the kit example's
// MedicineSearch): type a name or scan a code; up to eight products the
// SOURCE has in stock show under the box (the server search, ready stock read
// in the source warehouse), a code typed in full first; Enter (a scanner ends
// with it) adds the first one.
export function ProductSearch({ from, taken, onAdd }: ProductSearchProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const h = setTimeout(() => setQuery(text.trim()), 200);
    return () => clearTimeout(h);
  }, [text]);
  const res = useSourceProducts(from, query);
  const q = query.toLowerCase();
  const found = (res.data ?? [])
    .filter((p) => !taken.includes(p.id))
    .sort((a, b) => Number(b.sku.toLowerCase() === q) - Number(a.sku.toLowerCase() === q));
  const add = (p: Product) => {
    onAdd(p);
    setText("");
    setQuery("");
  };
  const k = "v2.transfers.form.";

  return (
    <Stack gap="1.5" w="full">
      <SearchInput
        w="full"
        value={text}
        onValueChange={({ value }) => setText(value)}
        placeholder={t(`${k}search`)}
        aria-label={t(`${k}search`)}
        disabled={!from}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          if (found[0] && query === text.trim()) add(found[0]);
        }}
        data-testid="line-search"
      />
      {!from && (
        <chakra.span textStyle="xs" color="ink.muted">
          {t(`${k}pickFirst`)}
        </chakra.span>
      )}
      {from && query !== "" && res.data && (
        <chakra.ul
          aria-label={t(`${k}results`)}
          listStyleType="none"
          m="0"
          p="1"
          borderWidth="1px"
          borderColor="border"
          rounded="md"
          data-testid="line-results"
        >
          {found.length === 0 && (
            <chakra.li px="2" py="1.5" textStyle="sm" color="ink.muted">
              {t(`${k}noMatch`)}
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
                  {p.name}{" "}
                  <chakra.span color="ink.muted" fontFamily="mono" textStyle="xs">
                    {p.sku}
                  </chakra.span>
                </chakra.span>
                <chakra.span color="ink.muted" whiteSpace="nowrap">
                  {num(p.readyStock, lang)} {p.unit}
                </chakra.span>
              </chakra.button>
            </chakra.li>
          ))}
        </chakra.ul>
      )}
    </Stack>
  );
}
