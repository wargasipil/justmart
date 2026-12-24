import { HStack, Stack } from "@chakra-ui/react";
import { AppShell, confirm, type DetailActions, type DetailTabTree, DetailPage, icons, SanSkeleton, StatusBadge, SummaryTiles } from "@wargasipil/san-ui-kit";
import { notify } from "../../../core/lib/notify";
import { ArchiveIcon, ArchiveRestoreIcon, ChefHatIcon, ClockIcon, CopyIcon, HistoryIcon, ListChecksIcon, PowerIcon, BikeIcon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useNavigate, useParams, useSearchParams } from "react-router";

import { ProductKind, type Product } from "@gen/inventory_iface/v1/product_pb";

import { QueryArea } from "../../../core/app/QueryArea";
import { useAuth } from "../../../core/lib/auth";
import { serverFieldError } from "../../../core/lib/formErrors";
import { canManageProducts } from "../../../core/lib/roles";
import { useArchive, useUnarchive } from "../../../core/routes/productDetail/mutations";
import { ProductPicture } from "../../../core/routes/productDetail/parts/ProductPicture";
import { useCategoryRefs, useProduct } from "../../../core/routes/productDetail/queries";
import { foodCostTone, money, percentText, soldDelta, useLangOf } from "./lang";
import { AvailabilityPanel, HistoryPanel } from "./parts/MenuPanels";
import { ChannelPricesPanel } from "../channels/ChannelPricesPanel";
import { CopyDialog } from "./parts/CopyDialog";
import { RecipePanel } from "./parts/RecipePanel";
import { useMenuItem, useRecipe, useSetSoldOut } from "./queries";
import { OptionsPanel } from "../options/OptionsPanel";
import { useOptions } from "../options/queries";
import { DOCUMENT_WIDTH } from "../../../core/app/pageWidth";

// /products/:id in a restaurant (mockup resto_menu_1): a menu item with its
// tiles (selling price, HPP from the recipe at the latest purchase prices,
// food cost against the category's target, sold in 30 days) and the rail
// tabs Resep / Pilihan / Harga per saluran (R9) / Ketersediaan / Riwayat. An
// ingredient opens its own page under Bahan baku.
export default function MenuItemPage() {
  const { id = "" } = useParams();
  const query = useProduct(id);
  return (
    <AppShell.Page width={DOCUMENT_WIDTH} back="/products">
      <QueryArea
        query={query}
        skeleton={
          <Stack gap="4">
            <SanSkeleton shape="line" w="40%" />
            <SanSkeleton shape="line" lines={3} />
          </Stack>
        }
      >
        {(p) => (p.kind === ProductKind.INGREDIENT ? <Navigate to={`/ingredients/${p.id}`} replace /> : <MenuItem product={p} />)}
      </QueryArea>
    </AppShell.Page>
  );
}

function MenuItem({ product: p }: { product: Product }) {
  const { t } = useTranslation();
  const lang = useLangOf();
  const navigate = useNavigate();
  const { user } = useAuth();
  const canManage = canManageProducts(user?.role);
  const [params, setParams] = useSearchParams();
  const [copying, setCopying] = useState(false);
  const recipe = useRecipe(p.id).data;
  const info = useMenuItem(p.id).data;
  const options = useOptions(p.id).data;
  const cats = useCategoryRefs(p.categoryId ? [p.categoryId] : []);
  const soldOut = useSetSoldOut();
  const archive = useArchive();
  const unarchive = useUnarchive();
  const k = (s: string, o: Record<string, unknown> = {}) => t(`pack.restaurant.menuItem.${s}`, o);
  const baseUnit = p.units.find((u) => u.isBase)?.name || p.unit;
  const avail = info?.availability;

  const toggleSoldOut = async () => {
    const next = !p.soldOut;
    try {
      await soldOut.mutateAsync({ productId: p.id, soldOut: next });
      notify(next ? k("markedSoldOut", { name: p.name }) : k("markedAvailable", { name: p.name }), "success");
    } catch (err) {
      notify(serverFieldError(err).message, "error");
    }
  };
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
    navigate("/products");
  };

  // Tandai habis is for every staff role (the till runs out); Ubah, copy and
  // archive are the catalog's writes.
  const actions: DetailActions = {
    main: canManage ? { value: "edit", label: t("common.edit"), icon: <icons.edit />, onSelect: () => navigate(`/products/${p.id}/edit`) } : undefined,
    others: [
      {
        value: "soldOut",
        label: p.soldOut ? k("markAvailable") : k("markSoldOut"),
        icon: <PowerIcon />,
        onSelect: () => void toggleSoldOut(),
      },
      ...(canManage ? [{ value: "copy", label: k("copyRecipe"), icon: <CopyIcon />, onSelect: () => setCopying(true) }] : []),
    ],
    more: !canManage
      ? []
      : p.active
        ? [{ value: "archive", label: t("common.archive"), icon: <ArchiveIcon />, destructive: true, onSelect: () => void setActive(false) }]
        : [{ value: "unarchive", label: t("inventory.products.unarchive"), icon: <ArchiveRestoreIcon />, onSelect: () => void setActive(true) }],
  };

  const tabs: DetailTabTree = [
    { value: "recipe", label: k("tab.recipe"), icon: <ChefHatIcon />, count: recipe?.lines.length },
    { value: "options", label: k("tab.options"), icon: <ListChecksIcon />, count: options?.groups.length },
    { value: "channels", label: k("tab.channels"), icon: <BikeIcon /> },
    { value: "availability", label: k("tab.availability"), icon: <ClockIcon />, needsAction: p.soldOut },
    { value: "history", label: k("tab.history"), icon: <HistoryIcon /> },
  ];

  const status = !p.active
    ? { status: "skipped" as const, label: t("common.archived") }
    : p.soldOut
      ? { status: "failed" as const, label: k("soldOut") }
      : avail && !avail.availableNow
        ? { status: "warning" as const, label: k("notNow") }
        : { status: "passed" as const, label: k("available") };
  const delta = info ? soldDelta(info.sold30d, info.soldPrev30d) : null;
  const tone = recipe ? foodCostTone(recipe.foodCostBp, recipe.targetBp, recipe.price) : "neutral";

  return (
    <>
      <DetailPage.Root
        tabs={tabs}
        value={params.get("tab") ?? "recipe"}
        onValueChange={({ value }) => setParams({ tab: value }, { replace: true })}
      >
        <DetailPage.Header
          back={{
            label: t("pack.restaurant.nav.menu"),
            href: "/products",
            onClick: (e) => {
              e.preventDefault();
              navigate("/products");
            },
          }}
          media={<ProductPicture productId={p.id} name={p.name} version={Number(p.imageUpdatedAt)} />}
          title={p.name}
          status={
            <HStack gap="1">
              <StatusBadge status={status.status} size="sm" label={status.label} data-testid="menu-status" />
            </HStack>
          }
          subtitle={[
            p.sku,
            cats.get(p.categoryId)?.name,
            recipe && recipe.lines.length > 0 ? k("fromRecipe") : k("noRecipe"),
            options && options.groups.length > 0 ? t("pack.restaurant.options.groups", { count: options.groups.length }) : "",
          ]
            .filter(Boolean)
            .join(" · ")}
          actions={actions}
        />
        <SummaryTiles.Root mb="4" data-testid="menu-tiles">
          <SummaryTiles.Tile label={k("tile.price")} value={money(p.units.find((u) => u.isBase)?.sellPrice ?? p.unitPrice, lang)} unit={`/ ${baseUnit}`} context={k("tile.priceContext")} />
          <SummaryTiles.Tile
            label={k("tile.hpp")}
            value={recipe ? (recipe.lines.length > 0 ? money(recipe.hpp, lang) : "—") : undefined}
            loading={!recipe}
            context={recipe?.costMissing ? k("tile.hppMissing") : k("tile.hppContext")}
            tone={recipe?.costMissing ? "warning" : "neutral"}
          />
          <SummaryTiles.Tile
            label={k("tile.foodCost")}
            value={recipe ? (recipe.price > 0n && recipe.lines.length > 0 ? percentText(recipe.foodCostBp, lang) : "—") : undefined}
            loading={!recipe}
            tone={tone === "ok" ? "good" : tone === "warn" ? "warning" : "neutral"}
            context={recipe && recipe.targetBp > 0 ? k("tile.target", { target: percentText(recipe.targetBp, lang) }) : k("tile.noTarget")}
          />
          <SummaryTiles.Tile
            label={k("tile.sold")}
            value={info ? String(info.sold30d) : undefined}
            loading={!info}
            unit={baseUnit}
            context={delta === null ? k("tile.soldNoCompare") : k("tile.soldDelta", { delta: `${delta > 0 ? "▲ " : delta < 0 ? "▼ " : ""}${Math.abs(delta)}` })}
            tone={delta === null ? "neutral" : delta >= 0 ? "good" : "warning"}
          />
        </SummaryTiles.Root>
        <DetailPage.Tabs>
          <RecipePanel productId={p.id} canManage={canManage} unit={baseUnit} />
          <OptionsPanel product={p} canManage={canManage} />
          <ChannelPricesPanel productId={p.id} hpp={recipe && recipe.lines.length > 0 ? Number(recipe.hpp) : null} canManage={canManage} />
          <AvailabilityPanel product={p} availableNow={avail?.availableNow} canManage={canManage} />
          <HistoryPanel productId={p.id} />
        </DetailPage.Tabs>
      </DetailPage.Root>
      {canManage && <CopyDialog from={p} open={copying} onClose={() => setCopying(false)} />}
    </>
  );
}
