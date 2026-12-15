import { Button } from "@chakra-ui/react";
import { DetailPage, FactList } from "@wargasipil/san-ui-kit";
import { BarcodeIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { Product } from "@gen/inventory_iface/v1/product_pb";

import { money } from "../format";
import { labelUnits } from "./LabelDialog";
import { MakersList } from "./MakersList";
import { PictureView } from "./PictureView";

interface OtherPanelsProps {
  product: Product;
  canManage: boolean;
  onPrintLabel(): void;
}

// OtherPanels: the approved pabrik (managers; the tab is not in a cashier's
// list, so the panel never renders for one), the photo, and the label tab
// (what a shelf label shows and the print button, soft since Edit is the
// screen's one solid button).
export function OtherPanels({ product: p, canManage, onPrintLabel }: OtherPanelsProps) {
  const { t } = useTranslation();
  return (
    <>
      {canManage && (
        <DetailPage.Panel value="makers">
          <MakersList product={p} />
        </DetailPage.Panel>
      )}
      <DetailPage.Panel value="picture">
        <PictureView product={p} canManage={canManage} />
      </DetailPage.Panel>
      <DetailPage.Panel
        value="label"
        actions={
          <Button size="sm" variant="subtle" colorPalette="brand" onClick={onPrintLabel}>
            <BarcodeIcon />
            {t("inventory.products.label.action")}
          </Button>
        }
      >
        <FactList
          align="start"
          items={[
            { id: "barcode", label: t("v2.productDetail.label.barcode"), value: p.sku },
            { id: "name", label: t("inventory.products.name"), value: p.name },
            ...labelUnits(p).map((u) => ({
              id: `unit-${u.id || "base"}`,
              label: `${t("v2.productDetail.label.prices")} · ${u.name}`,
              value: money(u.price),
            })),
          ]}
        />
      </DetailPage.Panel>
    </>
  );
}
