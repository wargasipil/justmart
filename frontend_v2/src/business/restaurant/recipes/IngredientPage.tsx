import { Box, HStack, Input, Stack, Text } from "@chakra-ui/react";
import { AppShell, type Column, confirm, DataTable, type DetailActions, type DetailTabTree, DetailPage, FormDialog, icons, SanSkeleton, StatusBadge, SummaryTiles } from "@wargasipil/san-ui-kit";
import { notify } from "../../../core/lib/notify";
import { ArchiveIcon, ArchiveRestoreIcon, ArrowLeftRightIcon, BoxesIcon, GaugeIcon, TruckIcon, UtensilsIcon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useNavigate, useParams, useSearchParams } from "react-router";

import { ProductKind, type Product } from "@gen/inventory_iface/v1/product_pb";
import type { IngredientRow, RecipeUse } from "@gen/inventory_iface/v1/recipe_pb";

import { QueryArea } from "../../../core/app/QueryArea";
import { useAuth } from "../../../core/lib/auth";
import { serverFieldError } from "../../../core/lib/formErrors";
import { canManageProducts } from "../../../core/lib/roles";
import { useArchive, useUnarchive } from "../../../core/routes/productDetail/mutations";
import { BatchesPanel } from "../../../core/routes/productDetail/parts/BatchesList";
import { FieldBox } from "../../../core/routes/productDetail/parts/FieldBox";
import { MovementsList, RestockList } from "../../../core/routes/productDetail/parts/HistoryLists";
import { ProductPicture } from "../../../core/routes/productDetail/parts/ProductPicture";
import { useCategoryRefs, useProduct } from "../../../core/routes/productDetail/queries";
import { Pager } from "../../../core/routes/suppliers/parts/Pager";
import { avgDaily, levelOf, packPriceText, qtyText, stockText, unitPriceText, useLangOf } from "./lang";
import { PAGE_SIZE, useIngredient, useRecipeUses, useSetMinStock } from "./queries";
import { DOCUMENT_WIDTH } from "../../../core/app/pageWidth";

// /ingredients/:id (mockup resto_bahan_1, phone "one ingredient"): the
// tiles Stok / Minimum / Harga beli terakhir / Pakai rata-rata, and the tabs
// Dipakai di (the menu items whose recipe takes it, with the amount),
// Batch (core's lots, Koreksi stok there), Mutasi, Pemasok (restock log).
// Managers only (decision 11: lots stay hidden from the till and waiters).
export default function IngredientPage() {
  const { id = "" } = useParams();
  const query = useProduct(id);
  return (
    <AppShell.Page width={DOCUMENT_WIDTH} back="/ingredients">
      <QueryArea
        query={query}
        skeleton={
          <Stack gap="4">
            <SanSkeleton shape="line" w="40%" />
            <SanSkeleton shape="line" lines={3} />
          </Stack>
        }
      >
        {(p) => (p.kind === ProductKind.INGREDIENT ? <Ingredient product={p} /> : <Navigate to={`/products/${p.id}`} replace />)}
      </QueryArea>
    </AppShell.Page>
  );
}

function Ingredient({ product: p }: { product: Product }) {
  const { t } = useTranslation();
  const lang = useLangOf();
  const navigate = useNavigate();
  const { user } = useAuth();
  const canManage = canManageProducts(user?.role);
  const [params, setParams] = useSearchParams();
  const [settingMin, setSettingMin] = useState(false);
  const info = useIngredient(p.id).data;
  const cats = useCategoryRefs(p.categoryId ? [p.categoryId] : []);
  const archive = useArchive();
  const unarchive = useUnarchive();
  const k = (s: string, o: Record<string, unknown> = {}) => t(`pack.restaurant.ingredient.${s}`, o);
  const unit = info ? { unit: info.unit, packUnit: info.packUnit, packFactor: info.packFactor } : null;

  const setActive = async (active: boolean) => {
    const ok = await confirm({
      title: active ? t("inventory.products.unarchive") : t("common.archive"),
      description: active ? t("inventory.products.confirmUnarchive") : t("inventory.products.confirmArchive"),
      confirmLabel: active ? t("inventory.products.unarchive") : t("common.archive"),
      destructive: !active,
      onConfirm: () => (active ? unarchive : archive).mutateAsync(p.id).then(() => undefined),
    });
    if (!ok) return;
    notify(t(active ? "v2.productDetail.archive.restored" : "v2.productDetail.archive.done"), "success");
    navigate("/ingredients");
  };

  const actions: DetailActions = {
    main: { value: "po", label: k("buy"), icon: <TruckIcon />, onSelect: () => navigate("/purchasing/new?suggest=1") },
    others: canManage
      ? [
          { value: "min", label: k("setMin"), icon: <GaugeIcon />, onSelect: () => setSettingMin(true) },
          { value: "edit", label: t("common.edit"), icon: <icons.edit />, onSelect: () => navigate(`/products/${p.id}/edit`, { state: { back: `/ingredients/${p.id}` } }) },
        ]
      : [],
    more: !canManage
      ? []
      : p.active
        ? [{ value: "archive", label: t("common.archive"), icon: <ArchiveIcon />, destructive: true, onSelect: () => void setActive(false) }]
        : [{ value: "unarchive", label: t("inventory.products.unarchive"), icon: <ArchiveRestoreIcon />, onSelect: () => void setActive(true) }],
  };

  const tabs: DetailTabTree = [
    { value: "uses", label: k("tab.uses"), icon: <UtensilsIcon />, count: info?.usedIn },
    { value: "batches", label: t("inventory.batches.title"), icon: <BoxesIcon />, needsAction: !!info && info.stock < 0n },
    { value: "movements", label: k("tab.movements"), icon: <ArrowLeftRightIcon /> },
    { value: "suppliers", label: k("tab.suppliers"), icon: <TruckIcon /> },
  ];
  const level = info ? levelOf(info.status) : "ok";

  return (
    <>
      <DetailPage.Root tabs={tabs} value={params.get("tab") ?? "uses"} onValueChange={({ value }) => setParams({ tab: value }, { replace: true })}>
        <DetailPage.Header
          back={{
            label: t("pack.restaurant.nav.ingredients"),
            href: "/ingredients",
            onClick: (e) => {
              e.preventDefault();
              navigate("/ingredients");
            },
          }}
          media={<ProductPicture productId={p.id} name={p.name} version={Number(p.imageUpdatedAt)} />}
          title={p.name}
          status={
            <HStack gap="1">
              {!p.active ? (
                <StatusBadge size="sm" status="skipped" label={t("common.archived")} />
              ) : level === "minus" ? (
                <StatusBadge size="sm" status="failed" label={t("pack.restaurant.ingredients.status.minus")} />
              ) : level === "low" ? (
                <StatusBadge size="sm" status="warning" label={t("pack.restaurant.ingredients.status.low")} />
              ) : null}
            </HStack>
          }
          subtitle={[p.sku, cats.get(p.categoryId)?.name, info ? k("unitLine", { unit: info.unit }) : ""].filter(Boolean).join(" · ")}
          actions={actions}
        />
        {info && info.stock < 0n && (
          <DetailPage.Warnings
            items={[
              {
                id: "minus",
                severity: "urgent",
                text: k("minusText", { qty: stockText(info.stock, unit!, lang) }),
                linkLabel: k("seeBatches"),
                tab: "batches",
              },
            ]}
          />
        )}
        <SummaryTiles.Root mb="4" data-testid="ingredient-tiles">
          <SummaryTiles.Tile
            label={k("tile.stock")}
            value={info && unit ? stockText(info.stock, unit, lang) : undefined}
            loading={!info}
            tone={level === "minus" ? "danger" : level === "low" ? "warning" : "neutral"}
            context={info && unit ? qtyText(info.stock, info.unit, lang) : undefined}
          />
          <SummaryTiles.Tile
            label={k("tile.min")}
            value={info && unit ? (info.minStock > 0n ? stockText(info.minStock, unit, lang) : "—") : undefined}
            loading={!info}
            context={info && info.minStock === 0n ? k("tile.noMin") : undefined}
          />
          <SummaryTiles.Tile
            label={k("tile.price")}
            value={info && unit ? packPriceText(info.costNum, info.costDen, unit, lang) : undefined}
            loading={!info}
            context={info && unit && info.packUnit ? unitPriceText(info.costNum, info.costDen, info.unit, lang) : k("tile.priceContext")}
          />
          <SummaryTiles.Tile
            label={k("tile.avg")}
            value={info && unit ? k("perDay", { qty: stockText(Math.round(avgDaily(info.used30d) * 100) / 100, unit, lang) }) : undefined}
            loading={!info}
            context={info && unit ? k("tile.avgContext", { qty: stockText(info.used30d, unit, lang) }) : undefined}
          />
        </SummaryTiles.Root>
        <DetailPage.Tabs>
          <DetailPage.Panel value="uses">
            <UsesList productId={p.id} unit={info?.unit ?? ""} />
          </DetailPage.Panel>
          <BatchesPanel product={p} canManage={canManage} />
          <DetailPage.Panel value="movements">
            <MovementsList productId={p.id} />
          </DetailPage.Panel>
          <DetailPage.Panel value="suppliers">
            <RestockList productId={p.id} />
          </DetailPage.Panel>
        </DetailPage.Tabs>
      </DetailPage.Root>
      {canManage && info && <MinDialog row={info} open={settingMin} onClose={() => setSettingMin(false)} />}
    </>
  );
}

function UsesList({ productId, unit }: { productId: string; unit: string }) {
  const { t } = useTranslation();
  const lang = useLangOf();
  const navigate = useNavigate();
  const [page, setPage] = useState(0);
  const q = useRecipeUses(productId, page);
  const k = (s: string) => t(`pack.restaurant.ingredient.${s}`);
  const columns: Column<RecipeUse>[] = [
    {
      key: "name",
      header: k("col.menu"),
      sortable: false,
      card: "title",
      cell: (u) => (
        <Box minW="0">
          <Text fontWeight="semibold" truncate color={u.active ? undefined : "ink.muted"}>
            {u.name}
          </Text>
          <Text textStyle="xs" color="ink.muted">
            {u.active ? u.sku : t("common.archived")}
          </Text>
        </Box>
      ),
    },
    { key: "qty", header: k("col.qty"), sortable: false, numeric: true, cell: (u) => qtyText(u.qtyBase, unit, lang), card: "badge" },
  ];
  return (
    <QueryArea query={q} skeleton={<SanSkeleton shape="line" lines={4} />}>
      {(d) => (
        <>
          <DataTable.Root<RecipeUse> rows={d.rows} columns={columns} rowKey={(u) => u.productId} pageSize={PAGE_SIZE} onRowClick={(u) => navigate(`/products/${u.productId}`)} label={k("tab.uses")}>
            <DataTable.Table empty={k("noUses")} />
          </DataTable.Root>
          <Pager page={page} pageSize={PAGE_SIZE} total={d.total} onPageChange={setPage} />
        </>
      )}
    </QueryArea>
  );
}

// MinDialog sets the ingredient's stock minimum, typed in its pack unit when
// it has one ("2" kg = 2000 g), or in the recipe unit.
function MinDialog({ row, open, onClose }: { row: IngredientRow; open: boolean; onClose(): void }) {
  return <MinForm key={open ? "open" : "closed"} row={row} open={open} onClose={onClose} />;
}

function MinForm({ row, open, onClose }: { row: IngredientRow; open: boolean; onClose(): void }) {
  const { t } = useTranslation();
  const save = useSetMinStock();
  const factor = row.packUnit && row.packFactor > 1n ? Number(row.packFactor) : 1;
  const unitName = factor > 1 ? row.packUnit : row.unit;
  const [value, setValue] = useState(row.minStock > 0n ? String(Number(row.minStock) / factor) : "");
  const [error, setError] = useState<string>();
  const k = (s: string, o: Record<string, unknown> = {}) => t(`pack.restaurant.ingredient.${s}`, o);
  const submit = async () => {
    const n = value.trim() === "" ? 0 : Number(value.replace(",", "."));
    if (!Number.isFinite(n) || n < 0) {
      setError(t("serverErrors.recipe.minStockInvalid"));
      return false;
    }
    try {
      await save.mutateAsync({ productId: row.id, minStock: BigInt(Math.round(n * factor)) });
    } catch (err) {
      setError(serverFieldError(err).message);
      return false;
    }
    notify(k("minSaved"), "success");
    onClose();
  };
  return (
    <FormDialog
      open={open}
      onOpenChange={({ open: o }) => !o && onClose()}
      title={k("setMin")}
      description={k("minDescription")}
      saveLabel={t("common.save")}
      cancelLabel={t("common.cancel")}
      failedTitle={t("v2.saveFailed")}
      onSubmit={submit}
    >
      <FieldBox label={k("minLabel")} error={error} hint={factor > 1 ? k("minHint", { factor, unit: row.unit, pack: row.packUnit }) : undefined}>
        <HStack gap="2">
          <Input name="minStock" inputMode="decimal" value={value} onChange={(e) => setValue(e.currentTarget.value)} maxW="40" aria-label={k("minLabel")} />
          <Text color="ink.muted">{unitName}</Text>
        </HStack>
      </FieldBox>
    </FormDialog>
  );
}
