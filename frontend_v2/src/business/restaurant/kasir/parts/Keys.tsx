import { chakra, HStack, Kbd, Text } from "@chakra-ui/react";
import { useTranslation } from "react-i18next";

import { KR } from "../useKasir";

const KEYS = [
  { key: "F2", label: "search" },
  { key: "F3", label: "type" },
  { key: "F4", label: "name" },
  { key: "F8", label: "pay" },
  { key: "Esc", label: "back" },
] as const;

// KasirKeys: the keyboard keys under the menu grid.
export function KasirKeys() {
  const { t } = useTranslation();
  return (
    <chakra.ul display="flex" gap="4" flexWrap="wrap" aria-label={t("v2.pos.keys")} data-testid="kasir-keys">
      {KEYS.map((k) => (
        <HStack as="li" key={k.key} gap="1.5">
          <Kbd size="sm">{k.key}</Kbd>
          <Text textStyle="xs" color="ink.muted">
            {t(`${KR}key.${k.label}`)}
          </Text>
        </HStack>
      ))}
    </chakra.ul>
  );
}
