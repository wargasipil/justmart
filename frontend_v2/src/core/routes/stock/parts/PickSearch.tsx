import { Box, Button, chakra, HStack, Stack, Text } from "@chakra-ui/react";
import { SearchInput } from "@wargasipil/san-ui-kit";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { type ReactNode, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

export interface PickItem {
  id: string;
  label: string;
  hint?: string;
}

export interface PickSearchProps<T> {
  // what is picked ("" = nothing yet) and how it reads once picked
  value: string;
  chosen?: ReactNode;
  onPick(item: T | null): void;
  search(query: string): Promise<T[]>;
  itemOf(item: T): PickItem;
  queryKey: string;
  placeholder: string;
  ariaLabel: string;
  empty: string;
  invalid?: boolean;
  // no "Ganti" button: the pick is fixed (e.g. opened from a product's page)
  fixed?: boolean;
  testId?: string;
}

// PickSearch picks one record by typing (name, code or SKU), searched on the
// server 250 ms after the last key, up to eight matches under the box (the
// kit's MedicineSearch shape, as the restock and agreement forms). Enter takes
// the first match (a scanner ends with Enter). Once picked it reads as the
// record with "Ganti".
export function PickSearch<T>(p: PickSearchProps<T>) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const h = setTimeout(() => setQuery(text.trim()), 250);
    return () => clearTimeout(h);
  }, [text]);
  const found = useQuery({
    queryKey: ["stock", "pick", p.queryKey, query],
    queryFn: () => p.search(query),
    enabled: query !== "" && !p.value,
    placeholderData: keepPreviousData,
  });

  if (p.value) {
    return (
      <HStack borderWidth="1px" borderColor="border" rounded="md" px="3" minH="10" justify="space-between" data-testid={p.testId ? `${p.testId}-chosen` : undefined}>
        <Box minW="0" textStyle="sm">
          {p.chosen ?? "…"}
        </Box>
        {!p.fixed && (
          <Button size="xs" variant="ghost" onClick={() => p.onPick(null)}>
            {t("v2.stock.pick.change")}
          </Button>
        )}
      </HStack>
    );
  }

  const rows = (found.data ?? []).slice(0, 8);
  const take = (item: T) => {
    p.onPick(item);
    setText("");
    setQuery("");
  };
  return (
    <Stack gap="1.5" w="full">
      <SearchInput
        w="full"
        value={text}
        onValueChange={({ value }) => setText(value)}
        placeholder={p.placeholder}
        aria-label={p.ariaLabel}
        aria-invalid={p.invalid || undefined}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          if (rows[0]) take(rows[0]);
        }}
        data-testid={p.testId}
      />
      {query !== "" && (
        <chakra.ul listStyleType="none" m="0" p="1" borderWidth="1px" borderColor="border" rounded="md" maxH="60" overflowY="auto">
          {rows.length === 0 && (
            <chakra.li px="2" py="1.5" textStyle="sm" color="ink.muted">
              {found.isFetching ? t("common.loading") : p.empty}
            </chakra.li>
          )}
          {rows.map((r) => {
            const it = p.itemOf(r);
            return (
              <chakra.li key={it.id}>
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
                  onClick={() => take(r)}
                >
                  <Text as="span" color="ink" truncate>
                    {it.label}
                  </Text>
                  {it.hint && (
                    <Text as="span" color="ink.muted" fontFamily="mono" whiteSpace="nowrap">
                      {it.hint}
                    </Text>
                  )}
                </chakra.button>
              </chakra.li>
            );
          })}
        </chakra.ul>
      )}
    </Stack>
  );
}
