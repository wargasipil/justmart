import { Box, Button, chakra, HStack, Stack, Text } from "@chakra-ui/react";
import { SearchInput } from "@wargasipil/san-ui-kit";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { useSupplierRefs, useSupplierSearch } from "../queries";
import { K } from "../words";

export interface SupplierSearchProps {
  value: string;
  onChange(id: string): void;
  invalid?: boolean;
  testId?: string;
}

// SupplierSearch picks one supplier by name or code, searched on the server
// (ListSuppliers, up to 8 matches, 250 ms after the last key; same shape as
// the kit's MedicineSearch). A chosen supplier shows as its name and code
// with "Ganti".
export function SupplierSearch({ value, onChange, invalid, testId = "supplier-search" }: SupplierSearchProps) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const h = setTimeout(() => setQuery(text.trim()), 250);
    return () => clearTimeout(h);
  }, [text]);
  const found = useSupplierSearch(query);
  const chosen = useSupplierRefs(value ? [value] : []).data?.get(value);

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

  const rows = (found.data ?? []).filter((s) => s.active);
  return (
    <Stack gap="1.5" w="full">
      <SearchInput
        w="full"
        value={text}
        onValueChange={({ value: v }) => setText(v)}
        placeholder={t(`${K}form.supplierSearch`)}
        aria-label={t("inventory.priceAgreements.supplier")}
        aria-invalid={invalid || undefined}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          if (rows[0]) onChange(rows[0].id);
        }}
        data-testid={testId}
      />
      {query !== "" && (
        <Box as="ul" listStyleType="none" m="0" p="1" borderWidth="1px" borderColor="border" rounded="md">
          {rows.length === 0 && (
            <chakra.li px="2" py="1.5" textStyle="sm" color="ink.muted">
              {found.isFetching ? t("common.loading") : t(`${K}form.noSupplier`)}
            </chakra.li>
          )}
          {rows.map((s) => (
            <chakra.li key={s.id}>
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
                onClick={() => {
                  onChange(s.id);
                  setText("");
                }}
              >
                <chakra.span color="ink" truncate>
                  {s.name}
                </chakra.span>
                <chakra.span color="ink.muted" fontFamily="mono" whiteSpace="nowrap">
                  {s.code}
                </chakra.span>
              </chakra.button>
            </chakra.li>
          ))}
        </Box>
      )}
    </Stack>
  );
}
