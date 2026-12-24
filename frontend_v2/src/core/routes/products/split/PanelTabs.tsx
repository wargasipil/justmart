import { Box, Button, chakra, HStack, Menu, Portal } from "@chakra-ui/react";
import { type DetailTabTree, tabCountText, useT } from "@wargasipil/san-ui-kit";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { tabGroups } from "./tabGroups";

// PanelTabs is the product page's tab row at half width: Ringkasan plus one
// button per group (Harga, Stok, Riwayat, Lainnya), each opening a small menu
// of its tabs (Chakra Menu). The open group reads "Stok · Batch"; a group
// holding a tab that needs action carries the dot; counts sit in the menu as
// in the full page's rail.
export function PanelTabs({ tree, value, onSelect }: { tree: DetailTabTree; value: string; onSelect(value: string): void }) {
  const { t } = useTranslation();
  const { lang } = useT();
  const groups = tabGroups(tree, value);
  return (
    <HStack
      as="nav"
      aria-label={t("v2.products.split.tabs")}
      gap="0"
      borderBottomWidth="1px"
      borderColor="border"
      mb="4"
      flexWrap="nowrap"
      overflowX="auto"
      data-testid="panel-tabs"
    >
      {groups.map((g) => {
        const look = {
          variant: "ghost" as const,
          size: "sm" as const,
          rounded: "none",
          px: "2",
          flexShrink: 0,
          gap: "1",
          mb: "-1px",
          borderWidth: "0",
          borderBottomWidth: "2px",
          borderBottomColor: g.active ? "brand.solid" : "transparent",
          color: g.active ? "brand.fg" : "ink.muted",
          fontWeight: g.active ? "semibold" : "medium",
        };
        const dot = g.needsAction && (
          <Box as="span" boxSize="1.5" rounded="full" bg="orange.solid" data-testid={`panel-dot-${g.key}`} aria-label={t("v2.products.split.needsAction")} />
        );
        if (g.tab) {
          const tab = g.tab;
          return (
            <Button key={g.key} {...look} aria-current={g.active ? "true" : undefined} onClick={() => onSelect(tab.value)} data-testid={`panel-tab-${tab.value}`}>
              {g.title}
              {dot}
            </Button>
          );
        }
        return (
          <Menu.Root key={g.key} positioning={{ placement: "bottom-start" }}>
            <Menu.Trigger asChild>
              <Button {...look} aria-current={g.active ? "true" : undefined} data-testid={`panel-tab-${g.key}`}>
                {g.title}
                {dot}
                <ChevronDownIcon size={14} />
              </Button>
            </Menu.Trigger>
            <Portal>
              <Menu.Positioner>
                <Menu.Content minW="48" data-testid={`panel-menu-${g.key}`}>
                  {g.tabs.map((tab) => (
                    <Menu.Item key={tab.value} value={tab.value} onSelect={() => onSelect(tab.value)} data-testid={`panel-tabitem-${tab.value}`}>
                      {tab.icon}
                      <Box flex="1">{tab.label}</Box>
                      {tab.needsAction && <Box as="span" boxSize="1.5" rounded="full" bg="orange.solid" />}
                      {tab.count !== undefined && (
                        <chakra.span textStyle="xs" color="ink.muted">
                          {tabCountText(tab.count, lang)}
                        </chakra.span>
                      )}
                      {tab.value === value && <CheckIcon />}
                    </Menu.Item>
                  ))}
                </Menu.Content>
              </Menu.Positioner>
            </Portal>
          </Menu.Root>
        );
      })}
    </HStack>
  );
}
