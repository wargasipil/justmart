import { Box, Button, chakra, HStack, Stack, Text } from "@chakra-ui/react";
import { SearchInput } from "@wargasipil/san-ui-kit";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { useMakerNames, useMakerSearch } from "../queries";
import { K } from "../words";

export interface MakerSearchProps {
  value: string;
  onChange(id: string): void;
  testId?: string;
}

// MakerSearch picks one pabrik by name or code for the list's filter,
// searched on the server (SearchManufacturers, 8 matches, 250 ms after the
// last key), the same shape as SupplierSearch. Archived makers are offered
// too: an order placed before a factory was archived still came from it.
export function MakerSearch({ value, onChange, testId = "maker-search" }: MakerSearchProps) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const h = setTimeout(() => setQuery(text.trim()), 250);
    return () => clearTimeout(h);
  }, [text]);
  const found = useMakerSearch(query);
  const chosen = useMakerNames(value ? [value] : []).data?.get(value);

  if (value) {
    return (
      <HStack borderWidth="1px" borderColor="border" rounded="md" px="3" minH="10" justify="space-between" data-testid={`${testId}-chosen`}>
        <Text textStyle="sm" truncate>
          {chosen ? chosen.name : "…"}
          {chosen?.code && (
            <chakra.span color="ink.muted" fontFamily="mono" ms="2">
              {chosen.code}
            </chakra.span>
          )}
        </Text>
        <Button size="xs" variant="ghost" onClick={() => onChange("")}>
          {t(`${K}form.supplierChange`)}
        </Button>
      </HStack>
    );
  }

  const rows = found.data ?? [];
  return (
    <Stack gap="1.5" w="full">
      <SearchInput
        w="full"
        value={text}
        onValueChange={({ value: v }) => setText(v)}
        placeholder={t(`${K}filter.makerSearch`)}
        aria-label={t(`${K}filter.maker`)}
        data-testid={testId}
      />
      {query !== "" && (
        <Box borderWidth="1px" borderColor="border" rounded="md" p="1">
          {rows.length === 0 ? (
            <Text textStyle="sm" color="ink.muted" px="2" py="1">
              {found.isFetching ? t("common.loading") : t(`${K}filter.makerNone`)}
            </Text>
          ) : (
            rows.map((m) => (
              <Button
                key={m.id}
                variant="ghost"
                size="sm"
                w="full"
                justifyContent="flex-start"
                onClick={() => {
                  onChange(m.id);
                  setText("");
                }}
              >
                <Text truncate>{m.name}</Text>
                {m.code && (
                  <Text as="span" color="ink.muted" fontFamily="mono" textStyle="xs">
                    {m.code}
                  </Text>
                )}
              </Button>
            ))
          )}
        </Box>
      )}
    </Stack>
  );
}
