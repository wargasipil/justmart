import { Box, Button, chakra, CloseButton, HStack, IconButton, Menu, Portal, Stack } from "@chakra-ui/react";
import { DetailPage, flatTabs, icons, resolveTab, SanSkeleton, StatusBadge } from "@wargasipil/san-ui-kit";
import { ArchiveIcon, ArchiveRestoreIcon, BarcodeIcon } from "lucide-react";

import type { Product } from "@gen/inventory_iface/v1/product_pb";

import { QueryArea } from "../../../app/QueryArea";
import { DetailPanels, useProductDetail } from "../../productDetail/model";
import { LabelDialog } from "../../productDetail/parts/LabelDialog";
import { ProductPicture } from "../../productDetail/parts/ProductPicture";
import { useProduct } from "../../productDetail/queries";
import { categoryName } from "../categories";
import { useCategories } from "../queries";
import { PanelTabs } from "./PanelTabs";

export interface ProductPanelProps {
  id: string;
  // tab: the open tab (kept when the user moves to another product).
  tab: string;
  onTab(tab: string): void;
  onClose(): void;
  // onFull opens the product's full page on the given tab.
  onFull(tab: string): void;
  onEdit(p: Product): void;
}

// ProductPanel is the right half of the products list's split view: the same
// product page as /products/:id (same tabs, warnings, role gates, panels),
// laid out for half the width: a compact header (picture, name + badges,
// SKU · category, X), the actions (Buka halaman penuh, Ubah for managers,
// "..." with Cetak barcode and Arsipkan / Pulihkan), the warning bar, the tab
// groups and the open tab's panel.
export function ProductPanel(props: ProductPanelProps) {
  const query = useProduct(props.id);
  return (
    <Box data-testid="product-panel" data-product={props.id} minW="0">
      <QueryArea
        query={query}
        skeleton={
          <Stack gap="4" p="1">
            <SanSkeleton shape="line" w="60%" h="8" />
            <SanSkeleton shape="line" lines={4} />
          </Stack>
        }
      >
        {(p) => <PanelBody {...props} product={p} />}
      </QueryArea>
    </Box>
  );
}

function PanelBody({ product: p, tab, onTab, onClose, onFull, onEdit }: ProductPanelProps & { product: Product }) {
  const { t, canManage, rx, expiry, tabs, warnings, labeling, setLabeling, setActive } = useProductDetail(p, () => onClose());
  const categories = useCategories().data ?? [];
  // A tab this role does not have (Pabrik for the till) falls back to the first.
  const value = resolveTab(flatTabs(tabs), tab) ?? "summary";
  const sub = [p.sku, categoryName(categories, p.categoryId)].filter(Boolean).join(" · ");

  return (
    <>
      <DetailPage.Root tabs={tabs} value={value} onValueChange={({ value: v }) => onTab(v)}>
        <HStack align="flex-start" gap="3" mb="3">
          <Box boxSize="12" rounded="lg" overflow="hidden" bg="brand.subtle" color="brand.fg" flexShrink={0}>
            <ProductPicture productId={p.id} name={p.name} version={Number(p.imageUpdatedAt)} />
          </Box>
          <Stack gap="0.5" flex="1" minW="0">
            <HStack gap="2" flexWrap="wrap">
              <chakra.h2 textStyle="lg" fontWeight="semibold" color="ink" m="0" data-testid="panel-title">
                {p.name}
              </chakra.h2>
              {!p.active && <StatusBadge status="skipped" size="sm" label={t("common.archived")} />}
              {rx && p.prescriptionRequired && <StatusBadge status="info" size="sm" label={t("inventory.products.rxShort")} />}
            </HStack>
            <chakra.span textStyle="sm" color="ink.muted" truncate>
              {sub}
            </chakra.span>
          </Stack>
          <CloseButton size="sm" aria-label={t("v2.products.split.close")} onClick={onClose} data-testid="panel-close" />
        </HStack>

        <HStack gap="2" mb="3" flexWrap="wrap">
          <Button size="sm" variant="outline" onClick={() => onFull(value)} data-testid="panel-full">
            <icons.openExternal />
            {t("v2.products.split.full")}
          </Button>
          {canManage && (
            <Button size="sm" colorPalette="brand" onClick={() => onEdit(p)} data-testid="panel-edit">
              <icons.edit />
              {t("common.edit")}
            </Button>
          )}
          <Menu.Root positioning={{ placement: "bottom-end" }}>
            <Menu.Trigger asChild>
              <IconButton size="sm" variant="outline" aria-label={t("v2.products.split.more")} data-testid="panel-more">
                <icons.more />
              </IconButton>
            </Menu.Trigger>
            <Portal>
              <Menu.Positioner>
                <Menu.Content minW="44">
                  <Menu.Item value="print" onSelect={() => setLabeling(true)}>
                    <BarcodeIcon />
                    {t("inventory.products.label.action")}
                  </Menu.Item>
                  {canManage && <Menu.Separator />}
                  {canManage && p.active && (
                    <Menu.Item value="archive" color="red.fg" onSelect={() => void setActive(false)}>
                      <ArchiveIcon />
                      {t("common.archive")}
                    </Menu.Item>
                  )}
                  {canManage && !p.active && (
                    <Menu.Item value="unarchive" onSelect={() => void setActive(true)}>
                      <ArchiveRestoreIcon />
                      {t("inventory.products.unarchive")}
                    </Menu.Item>
                  )}
                </Menu.Content>
              </Menu.Positioner>
            </Portal>
          </Menu.Root>
        </HStack>

        <DetailPage.Warnings items={warnings} />
        <PanelTabs tree={tabs} value={value} onSelect={onTab} />
        <Box minW="0">
          <DetailPanels product={p} canManage={canManage} nearest={expiry?.nearest} onPrintLabel={() => setLabeling(true)} />
        </Box>
      </DetailPage.Root>
      <LabelDialog product={p} open={labeling} onClose={() => setLabeling(false)} />
    </>
  );
}
