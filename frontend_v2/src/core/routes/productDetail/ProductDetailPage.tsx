import { HStack, Stack } from "@chakra-ui/react";
import { AppShell, DetailPage, SanSkeleton, StatusBadge } from "@wargasipil/san-ui-kit";
import { useNavigate, useParams, useSearchParams } from "react-router";

import type { Product } from "@gen/inventory_iface/v1/product_pb";

import { QueryArea } from "../../app/QueryArea";
import { headerActions } from "./actions";
import { DetailPanels, useProductDetail } from "./model";
import { LabelDialog } from "./parts/LabelDialog";
import { ProductPicture } from "./parts/ProductPicture";
import { useProduct } from "./queries";

// /products/:id — one product (kit example product-detail on the real API):
// the header with the picture, name, SKU and badges; Edit (solid, opens the
// products screen's edit page), Print barcode, and Archive / Restore in "...";
// the expiry warning bar; and the grouped rail tabs, Summary first, then the
// lists the old page showed (old frontend routes/inventory/ProductDetail.tsx).
export default function ProductDetailPage() {
  const { id = "" } = useParams();
  const query = useProduct(id);
  return (
    <AppShell.Page width="detail" back="/products">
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
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { t, canManage, rx, expiry, tabs, warnings, baseUnit, maker, labeling, setLabeling, setActive } = useProductDetail(p, () =>
    navigate("/products"),
  );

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
          <DetailPanels product={p} canManage={canManage} nearest={expiry?.nearest} onPrintLabel={() => setLabeling(true)} />
        </DetailPage.Tabs>
      </DetailPage.Root>
      <LabelDialog product={p} open={labeling} onClose={() => setLabeling(false)} />
    </>
  );
}
