import { Box, chakra, HStack, IconButton, Menu, Portal, Text } from "@chakra-ui/react";
import { type Column, confirm, DataTable, DetailPage, SanSkeleton, StatusBadge } from "@wargasipil/san-ui-kit";
import { notify } from "../../../../core/lib/notify";
import { EllipsisIcon, InfoIcon, PencilIcon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { ProductKind } from "@gen/inventory_iface/v1/product_pb";
import type { RecipeCosting, RecipeLine } from "@gen/inventory_iface/v1/recipe_pb";

import { QueryArea } from "../../../../core/app/QueryArea";
import { serverFieldError } from "../../../../core/lib/formErrors";
import { useCategoryRefs } from "../../../../core/routes/productDetail/queries";
import { money, percentText, qtyText, stockLevel, stockText, unitPriceText, useLangOf } from "../lang";
import { useRecipe, useRemoveLine } from "../queries";
import { AddLineButton, LineDialog, type LineTarget } from "./LineDialog";

const LEVEL_STATUS = { minus: "failed", low: "warning", ok: "passed" } as const;

// RecipePanel is the Resep tab (mockup resto_menu_1): per ONE portion, each
// bahan with its amount in the recipe unit, its latest purchase price, the
// line cost and the stock now (red when minus); the HPP and food cost under
// it, and how the recipe is drawn at the till. Managers add / change /
// remove lines.
export function RecipePanel({ productId, canManage, unit }: { productId: string; canManage: boolean; unit: string }) {
  const { t } = useTranslation();
  const q = useRecipe(productId);
  const [target, setTarget] = useState<LineTarget | null>(null);
  const k = (s: string, o: Record<string, unknown> = {}) => t(`pack.restaurant.recipe.${s}`, o);
  return (
    <DetailPage.Panel
      value="recipe"
      title={k("perPortion", { unit })}
      count={q.data ? <span data-testid="recipe-count">{k("lines", { count: q.data.lines.length })}</span> : undefined}
      actions={canManage ? <AddLineButton onClick={() => setTarget({ productId, line: null })} /> : undefined}
    >
      <QueryArea query={q} skeleton={<SanSkeleton shape="line" lines={6} />}>
        {(c) => (
          <>
            <RecipeTable costing={c} canManage={canManage} onEdit={(line) => setTarget({ productId, line })} />
            <RecipeFoot costing={c} />
          </>
        )}
      </QueryArea>
      {canManage && <LineDialog target={target} onClose={() => setTarget(null)} />}
    </DetailPage.Panel>
  );
}

function RecipeTable({ costing: c, canManage, onEdit }: { costing: RecipeCosting; canManage: boolean; onEdit(l: RecipeLine): void }) {
  const { t } = useTranslation();
  const lang = useLangOf();
  const remove = useRemoveLine();
  const cats = useCategoryRefs(c.lines.map((l) => l.componentCategoryId));
  const k = (s: string, o: Record<string, unknown> = {}) => t(`pack.restaurant.recipe.${s}`, o);
  const kindText = (l: RecipeLine) =>
    cats.get(l.componentCategoryId)?.name || (l.componentKind === ProductKind.INGREDIENT ? t("glossary.ingredientCap") : t("glossary.productCap"));
  const stockBadge = (l: RecipeLine) => {
    const level = stockLevel(l.stock, l.minStock);
    return (
      <StatusBadge
        size="sm"
        status={LEVEL_STATUS[level]}
        label={k("stockNow", { qty: stockText(l.stock, { unit: l.unit, packUnit: l.packUnit, packFactor: l.packFactor }, lang) })}
      />
    );
  };
  const drop = async (l: RecipeLine) => {
    const ok = await confirm({
      title: k("removeTitle", { name: l.componentName }),
      description: k("removeText"),
      confirmLabel: k("remove"),
      destructive: true,
      onConfirm: async () => {
        try {
          await remove.mutateAsync(l.id);
        } catch (err) {
          throw new Error(serverFieldError(err).message);
        }
      },
    });
    if (ok) notify(k("removed", { name: l.componentName }), "success");
  };
  const columns: Column<RecipeLine>[] = [
    {
      key: "name",
      header: k("col.ingredient"),
      sortable: false,
      card: "title",
      cell: (l) => (
        <Box minW="0">
          <Text fontWeight="semibold" truncate>
            {l.componentName}
          </Text>
          <Text textStyle="xs" color="ink.muted" truncate>
            {kindText(l)}
          </Text>
        </Box>
      ),
    },
    { key: "qty", header: k("col.qty"), sortable: false, numeric: true, cell: (l) => qtyText(l.qtyBase, l.unit, lang), card: "meta" },
    {
      key: "price",
      header: k("col.price"),
      sortable: false,
      numeric: true,
      cell: (l) => <chakra.span color="ink.muted">{unitPriceText(l.costNum, l.costDen, l.unit, lang)}</chakra.span>,
    },
    {
      key: "cost",
      header: k("col.cost"),
      sortable: false,
      numeric: true,
      cell: (l) => <chakra.span fontWeight="semibold">{l.costDen > 0n && l.costNum > 0n ? money(l.lineCost, lang) : "—"}</chakra.span>,
      card: "badge",
    },
    { key: "stock", header: k("col.stock"), sortable: false, cell: stockBadge, card: "meta" },
    ...(canManage
      ? [
          {
            key: "actions",
            header: "",
            sortable: false,
            width: "5rem",
            cell: (l: RecipeLine) => (
              <HStack gap="0" justify="end" onClick={(e) => e.stopPropagation()}>
                <IconButton size="xs" variant="ghost" aria-label={k("edit", { name: l.componentName })} onClick={() => onEdit(l)}>
                  <PencilIcon />
                </IconButton>
                <Menu.Root positioning={{ placement: "bottom-end" }}>
                  <Menu.Trigger asChild>
                    <IconButton size="xs" variant="ghost" aria-label={k("more", { name: l.componentName })}>
                      <EllipsisIcon />
                    </IconButton>
                  </Menu.Trigger>
                  <Portal>
                    <Menu.Positioner>
                      <Menu.Content minW="40">
                        <Menu.Item value="remove" color="red.fg" onSelect={() => void drop(l)}>
                          {k("remove")}
                        </Menu.Item>
                      </Menu.Content>
                    </Menu.Positioner>
                  </Portal>
                </Menu.Root>
              </HStack>
            ),
          } satisfies Column<RecipeLine>,
        ]
      : []),
  ];
  return (
    <DataTable.Root<RecipeLine> rows={c.lines} columns={columns} rowKey={(l) => l.id} pageSize={200} label={k("title")}>
      <DataTable.Table empty={k("empty")} />
    </DataTable.Root>
  );
}

function RecipeFoot({ costing: c }: { costing: RecipeCosting }) {
  const { t } = useTranslation();
  const lang = useLangOf();
  const k = (s: string, o: Record<string, unknown> = {}) => t(`pack.restaurant.recipe.${s}`, o);
  return (
    <>
      <HStack justify="end" gap="6" mt="3" textStyle="sm" flexWrap="wrap" data-testid="recipe-foot">
        <HStack gap="2">
          <Text color="ink.muted">{k("hppPerPortion")}</Text>
          <Text fontWeight="semibold">{money(c.hpp, lang)}</Text>
        </HStack>
        <HStack gap="2">
          <Text color="ink.muted">{k("foodCost")}</Text>
          <Text fontWeight="semibold">{c.price > 0n ? percentText(c.foodCostBp, lang) : "—"}</Text>
        </HStack>
      </HStack>
      {c.costMissing && (
        <Text textStyle="xs" color="warning.fg" textAlign="end" mt="1">
          {k("costMissing")}
        </Text>
      )}
      <HStack align="start" gap="2" mt="4" p="3" borderWidth="1px" borderStyle="dashed" rounded="md" textStyle="xs" color="ink.muted">
        <Box pt="0.5">
          <InfoIcon size={14} />
        </Box>
        <Text>{k("note")}</Text>
      </HStack>
    </>
  );
}
