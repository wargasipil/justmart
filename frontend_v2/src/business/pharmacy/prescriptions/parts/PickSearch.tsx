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
  // what is chosen: shown as its label with "Ganti" (none = the search box).
  chosen?: { id: string; label: string; hint?: string } | null;
  onPick(item: T): void;
  onClear?(): void;
  // search runs on the server 250 ms after the last key.
  search(query: string): Promise<T[]>;
  itemOf(item: T): PickItem;
  queryKey: string;
  placeholder: string;
  ariaLabel: string;
  empty: string;
  changeLabel: string;
  // footer closes the match list (a function gets the typed text, e.g. to
  // offer "add it as new").
  footer?: ReactNode | ((query: string) => ReactNode);
  invalid?: boolean;
  testId: string;
}

// PickSearch picks one thing searched on the server (a patient, a
// medicine): a search box with up to eight matches under it, Enter takes the
// first one; a chosen thing shows as its name with "Ganti". Same shape as
// the price agreements' SupplierSearch.
export function PickSearch<T>(p: PickSearchProps<T>) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const h = setTimeout(() => setQuery(text.trim()), 250);
    return () => clearTimeout(h);
  }, [text]);
  const found = useQuery({
    queryKey: ["pick", p.queryKey, query],
    queryFn: () => p.search(query),
    enabled: query !== "",
    placeholderData: keepPreviousData,
  });

  if (p.chosen) {
    return (
      <HStack borderWidth="1px" borderColor="border" rounded="md" px="3" minH="10" justify="space-between" data-testid={`${p.testId}-chosen`}>
        <Text textStyle="sm" truncate>
          {p.chosen.label}
          {p.chosen.hint && (
            <chakra.span color="ink.muted" ms="2">
              {p.chosen.hint}
            </chakra.span>
          )}
        </Text>
        {p.onClear && (
          <Button size="xs" variant="ghost" onClick={p.onClear}>
            {p.changeLabel}
          </Button>
        )}
      </HStack>
    );
  }

  const rows = found.data ?? [];
  const pick = (item: T) => {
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
          if (rows[0] && query === text.trim()) pick(rows[0]);
        }}
        data-testid={p.testId}
      />
      {query !== "" && (
        <Box as="ul" listStyleType="none" m="0" p="1" borderWidth="1px" borderColor="border" rounded="md" bg="surface">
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
                  onClick={() => pick(r)}
                >
                  <chakra.span color="ink" truncate>
                    {it.label}
                  </chakra.span>
                  {it.hint && (
                    <chakra.span color="ink.muted" whiteSpace="nowrap">
                      {it.hint}
                    </chakra.span>
                  )}
                </chakra.button>
              </chakra.li>
            );
          })}
          {p.footer && (
            <chakra.li px="2" py="1.5" textStyle="xs" color="ink.muted">
              {typeof p.footer === "function" ? p.footer(text.trim()) : p.footer}
            </chakra.li>
          )}
        </Box>
      )}
    </Stack>
  );
}
