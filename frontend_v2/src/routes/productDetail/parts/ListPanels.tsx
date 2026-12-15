import { DetailPage } from "@wargasipil/san-ui-kit";

import type { Product } from "@gen/inventory_iface/v1/product_pb";

import { BatchesList } from "./BatchesList";
import { DiscountsList } from "./DiscountsList";
import { MovementsList, RestockList, TierPriceList, UnitPriceList } from "./HistoryLists";
import { TiersList, UnitsTable } from "./PriceLists";

// ListPanels are the tabs that hold a related list (kit rule 7). A panel
// renders only while its tab is selected, so each list's query runs only when
// its tab is opened.
export function ListPanels({ product: p, canManage }: { product: Product; canManage: boolean }) {
  return (
    <>
      <DetailPage.Panel value="units">
        <UnitsTable product={p} />
      </DetailPage.Panel>
      <DetailPage.Panel value="tiers">
        <TiersList product={p} canManage={canManage} />
      </DetailPage.Panel>
      <DetailPage.Panel value="discounts">
        <DiscountsList product={p} canManage={canManage} />
      </DetailPage.Panel>
      <DetailPage.Panel value="batches">
        <BatchesList product={p} canManage={canManage} />
      </DetailPage.Panel>
      <DetailPage.Panel value="movements">
        <MovementsList productId={p.id} />
      </DetailPage.Panel>
      <DetailPage.Panel value="selling-price">
        <UnitPriceList productId={p.id} />
      </DetailPage.Panel>
      <DetailPage.Panel value="tier-price">
        <TierPriceList productId={p.id} />
      </DetailPage.Panel>
      <DetailPage.Panel value="restock-price">
        <RestockList productId={p.id} />
      </DetailPage.Panel>
    </>
  );
}
