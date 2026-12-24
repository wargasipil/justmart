import { confirm } from "@wargasipil/san-ui-kit";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Batch } from "@gen/inventory_iface/v1/batch_pb";
import type { Product } from "@gen/inventory_iface/v1/product_pb";

import { useAuth } from "../../lib/auth";
import { notify } from "../../lib/notify";
import { canManageProducts } from "../../lib/roles";
import { usePack } from "../../pack/active";
import { useArchive, useUnarchive } from "./mutations";
import { ListPanels } from "./parts/ListPanels";
import { OtherPanels } from "./parts/OtherPanels";
import { SummaryPanel } from "./parts/SummaryPanel";
import { useExpiryOverview, useManufacturerRefs } from "./queries";
import { tabsFor, warningsOf } from "./tabs";

// useProductDetail is what a product's page knows, shared by the full page
// (/products/:id) and the products list's side panel (split view), so both
// show the same tabs, warnings and role gates: one source, two layouts.
// afterArchive runs after Archive (false) or Restore (true) went through.
export function useProductDetail(p: Product, afterArchive: (restored: boolean) => void) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const canManage = canManageProducts(user?.role);
  const rx = usePack().features.prescriptions;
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
    afterArchive(active);
  };

  return { t, canManage, rx, expiry, tabs, warnings, baseUnit, maker, labeling, setLabeling, setActive };
}

// DetailPanels: every tab's content, Summary first. Each panel shows only
// while its tab is the open one (the kit's DetailPage.Panel).
export function DetailPanels({
  product: p,
  canManage,
  nearest,
  onPrintLabel,
}: {
  product: Product;
  canManage: boolean;
  nearest?: Batch;
  onPrintLabel(): void;
}) {
  return (
    <>
      <SummaryPanel product={p} nearest={nearest} />
      <ListPanels product={p} canManage={canManage} />
      <OtherPanels product={p} canManage={canManage} onPrintLabel={onPrintLabel} />
    </>
  );
}
