import { Box, chakra, HStack, Kbd, Splitter } from "@chakra-ui/react";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import type { Product } from "@gen/inventory_iface/v1/product_pb";

import { ProductPanel } from "./ProductPanel";
import { readSplit, saveSplit, SPLIT_MIN } from "./splitSize";

export interface SplitViewProps {
  // list: the table and its pager (left).
  list: ReactNode;
  id: string;
  tab: string;
  onTab(tab: string): void;
  onClose(): void;
  onFull(tab: string): void;
  onEdit(p: Product): void;
}

// SplitView is the products list's split (desktop): the list on the left
// with the keys hint under it, the product's page on the right, a draggable
// divider between (Chakra Splitter; 50/50 at first, each side at least 35%,
// the dragged size kept per PC). Both sides scroll on their own inside a box
// one screen tall.
export function SplitView({ list, id, tab, onTab, onClose, onFull, onEdit }: SplitViewProps) {
  const { t } = useTranslation();
  const [size] = useState(readSplit);
  return (
    <Box h="calc(100dvh - 6rem)" minH="30rem">
      <Splitter.Root
        data-testid="product-split"
        panels={[
          { id: "list", minSize: SPLIT_MIN },
          { id: "panel", minSize: SPLIT_MIN },
        ]}
        defaultSize={size}
        onResizeEnd={({ size: next }) => saveSplit(next)}
      >
        <Splitter.Panel id="list">
          <Box h="full" overflowY="auto" pe="3" data-testid="split-list">
            {list}
            <SplitHint />
          </Box>
        </Splitter.Panel>
        <Splitter.ResizeTrigger id="list:panel" aria-label={t("v2.products.split.resize")} data-testid="split-divider">
          <Splitter.ResizeTriggerSeparator />
          <Splitter.ResizeTriggerIndicator />
        </Splitter.ResizeTrigger>
        <Splitter.Panel id="panel">
          <Box h="full" overflowY="auto" ps="4" pe="1">
            <ProductPanel id={id} tab={tab} onTab={onTab} onClose={onClose} onFull={onFull} onEdit={onEdit} />
          </Box>
        </Splitter.Panel>
      </Splitter.Root>
    </Box>
  );
}

// SplitHint: the split view's keys, under the list.
function SplitHint() {
  const { t } = useTranslation();
  return (
    <HStack justify="flex-end" gap="1.5" mt="2" textStyle="xs" color="ink.muted" data-testid="split-hint" flexWrap="wrap">
      <Kbd size="sm">↑</Kbd>
      <Kbd size="sm">↓</Kbd>
      <chakra.span>{t("v2.products.split.hintMove")}</chakra.span>
      <chakra.span aria-hidden>·</chakra.span>
      <Kbd size="sm">Enter</Kbd>
      <chakra.span>{t("v2.products.split.hintFull")}</chakra.span>
      <chakra.span aria-hidden>·</chakra.span>
      <Kbd size="sm">Esc</Kbd>
      <chakra.span>{t("v2.products.split.hintClose")}</chakra.span>
    </HStack>
  );
}
