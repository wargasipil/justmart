import { Box, Button, HStack, Input, Stack, Text } from "@chakra-ui/react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { useManufacturerSearch } from "../queries";

// ManufacturerPicker finds a pabrik by name or code (SearchManufacturers, on
// the server, as the old ManufacturerSelect) and hands its id to onPick.
// Already-listed ones are left out of the results.
export function ManufacturerPicker({ exclude, onPick }: { exclude: readonly string[]; onPick(id: string): void }) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const h = setTimeout(() => setQuery(text.trim()), 250);
    return () => clearTimeout(h);
  }, [text]);
  const search = useManufacturerSearch(query);
  const results = (search.data ?? []).filter((m) => m.active && !exclude.includes(m.id));

  return (
    <Stack gap="1">
      <Input
        size="sm"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={t("v2.products.form.makerSearch")}
        aria-label={t("inventory.products.addManufacturer")}
        // Enter must not save the whole page from here.
        onKeyDown={(e) => {
          if (e.key === "Enter") e.preventDefault();
        }}
      />
      {query !== "" && (
        <Box borderWidth="1px" rounded="md" p="1">
          {results.length === 0 ? (
            <Text textStyle="sm" color="ink.muted" px="2" py="1">
              {search.isFetching ? t("common.loading") : t("v2.products.form.makerNone")}
            </Text>
          ) : (
            results.map((m) => (
              <Button
                key={m.id}
                variant="ghost"
                size="sm"
                w="full"
                justifyContent="flex-start"
                onClick={() => {
                  onPick(m.id);
                  setText("");
                }}
              >
                <HStack gap="2" minW="0">
                  <Text truncate>{m.name}</Text>
                  {m.code && (
                    <Text color="ink.muted" fontFamily="mono" textStyle="xs">
                      {m.code}
                    </Text>
                  )}
                </HStack>
              </Button>
            ))
          )}
        </Box>
      )}
    </Stack>
  );
}
