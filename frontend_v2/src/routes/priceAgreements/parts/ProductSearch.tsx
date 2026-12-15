import { chakra, Stack } from "@chakra-ui/react";
import { SearchInput } from "@wargasipil/san-ui-kit";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Product } from "@gen/inventory_iface/v1/product_pb";

import { useProductSearch } from "../queries";
import { K } from "../words";

// ProductSearch adds lines to the form (kit MedicineSearch): type a name or
// SKU, or scan a barcode; up to eight matches from the server show under the
// box, and Enter (a scanner ends with it) adds the first one.
export function ProductSearch({ onAdd }: { onAdd(p: Product): void }) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const h = setTimeout(() => setQuery(text.trim()), 200);
    return () => clearTimeout(h);
  }, [text]);
  const search = useProductSearch(query);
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
    <Stack gap="1.5" w="full" mb="2">
      <SearchInput
        w="full"
        value={text}
        onValueChange={({ value }) => setText(value)}
        placeholder={t(`${K}form.search`)}
        aria-label={t(`${K}form.search`)}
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
        data-testid="line-search"
      />
      {query !== "" && (
        <chakra.ul listStyleType="none" m="0" p="1" borderWidth="1px" borderColor="border" rounded="md" data-testid="line-results">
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
                </chakra.span>
                <chakra.span color="ink.muted" fontFamily="mono" whiteSpace="nowrap">
                  {p.sku}
                </chakra.span>
              </chakra.button>
            </chakra.li>
          ))}
        </chakra.ul>
      )}
    </Stack>
  );
}
