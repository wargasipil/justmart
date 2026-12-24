import { HStack, Stack } from "@chakra-ui/react";
import { AppShell, confirm, DetailPage, SanSkeleton, StatusBadge } from "@wargasipil/san-ui-kit";
import { notify } from "../../lib/notify";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams, useSearchParams } from "react-router";

import type { Product } from "@gen/inventory_iface/v1/product_pb";

import { QueryArea } from "../../app/QueryArea";
import { useAuth } from "../../lib/auth";
import { canManageProducts } from "../../lib/roles";
import { usePack } from "../../pack/active";
import { headerActions } from "./actions";
import { useArchive, useUnarchive } from "./mutations";
import { LabelDialog } from "./parts/LabelDialog";
import { ListPanels } from "./parts/ListPanels";
import { OtherPanels } from "./parts/OtherPanels";
import { ProductPicture } from "./parts/ProductPicture";
import { SummaryPanel } from "./parts/SummaryPanel";
import { useExpiryOverview, useManufacturerRefs, useProduct } from "./queries";
import { tabsFor, warningsOf } from "./tabs";
import { DOCUMENT_WIDTH } from "../../app/pageWidth";

// /products/:id — one product (kit example product-detail on the real API):
// the header with the picture, name, SKU and badges; Edit (solid, opens the
// products screen's edit page), Print barcode, and Archive / Restore in "...";
// the expiry warning bar; and the grouped rail tabs, Summary first, then the
// lists the old page showed (old frontend routes/inventory/ProductDetail.tsx).
export default function ProductDetailPage() {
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
        {(p) => <ProductDetail product={p} />}
      </QueryArea>
    </AppShell.Page>
  );
}

function ProductDetail({ product: p }: { product: Product }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const canManage = canManageProducts(user?.role);
  const rx = usePack().features.prescriptions;
  const [params, setParams] = useSearchParams();
  const [labeling, setLabeling] = useState(false);
  const expiry = useExpiryOverview(p.id).data;
  const makers = useManufacturerRefs(p.manufacturerId ? [p.manufacturerId] : []);
  const archive = useArchive();
  const unarchive = useUnarchive();

  const tabs = useMemo(() => tabsFor(t, p, canManage, expiry), [t, p, canManage, expiry]);
  const warnings = useMemo(() => warningsOf(t, expiry), [t, expiry]);
  const baseUnit = p.units.find((u) => u.isBase)?.name || p.unit;
  const maker = makers.get(p.manufacturerId);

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

  const actions = headerActions(t, p, canManage, {
    edit: () => navigate(`/products/${p.id}/edit`),
    printLabel: () => setLabeling(true),
    archive: () => void setActive(false),
    unarchive: () => void setActive(true),
  });

  return (
    <>
      <DetailPage.Root
        tabs={tabs}
        value={params.get("tab") ?? "summary"}
        onValueChange={({ value }) => setParams({ tab: value }, { replace: true })}
      >
        <DetailPage.Header
          back={{
            label: t("v2.productDetail.back"),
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
              <StatusBadge
                status={p.active ? "passed" : "skipped"}
                size="sm"
                label={p.active ? t("common.active") : t("common.archived")}
              />
              {rx && p.prescriptionRequired && (
                <StatusBadge status="info" size="sm" label={t("inventory.products.rxShort")} />
              )}
            </HStack>
          }
          subtitle={[p.sku, baseUnit, maker?.name].filter(Boolean).join(" · ")}
          actions={actions}
        />
        <DetailPage.Warnings items={warnings} />
        <DetailPage.Tabs>
          <SummaryPanel product={p} nearest={expiry?.nearest} />
          <ListPanels product={p} canManage={canManage} />
          <OtherPanels product={p} canManage={canManage} onPrintLabel={() => setLabeling(true)} />
        </DetailPage.Tabs>
      </DetailPage.Root>
      <LabelDialog product={p} open={labeling} onClose={() => setLabeling(false)} />
    </>
  );
}
