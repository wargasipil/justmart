import { chakra, useBreakpointValue } from "@chakra-ui/react";
import { DetailPage, FactList, formatShortDate, SanSkeleton, SummaryTiles, useT } from "@wargasipil/san-ui-kit";
import { useTranslation } from "react-i18next";

import type { Manufacturer } from "@gen/inventory_iface/v1/manufacturer_pb";

import { QueryArea } from "../../../app/QueryArea";
import { useProductCounts } from "../queries";
import { countText, ymdOfUnix } from "../shared";

// SummaryPanel is the first tab (kit guidelines section 5, "Detail pages",
// rule 5): one tile with how many products name this manufacturer (active and
// archived), then the plain facts. The kit example's "in stock" and "last
// restock" tiles are left out: no RPC gives them for a manufacturer.
export function SummaryPanel({ m }: { m: Manufacturer }) {
  const { t } = useTranslation();
  const { lang } = useT();
  const phone = useBreakpointValue({ base: true, md: false }, { ssr: false }) ?? false;
  const counts = useProductCounts(m.id);
  const none = t("v2.manufacturers.detail.none");
  const added = ymdOfUnix(m.createdAt);
  const f = (k: string) => t(`inventory.manufacturers.${k}`);

  return (
    <DetailPage.Panel value="summary">
      <QueryArea query={counts} skeleton={<SanSkeleton shape="block" h="20" mb="4" maxW="xs" />}>
        {(c) => (
          <SummaryTiles.Root mb="4">
            <SummaryTiles.Tile
              label={t(phone ? "v2.manufacturers.detail.tileProductsShort" : "v2.manufacturers.detail.tileProducts")}
              value={countText(c.all, lang)}
              context={
                phone
                  ? t("v2.manufacturers.detail.tileContextShort", { active: countText(c.active, lang) })
                  : t("v2.manufacturers.detail.tileContext", {
                      active: countText(c.active, lang),
                      archived: countText(c.all - c.active, lang),
                    })
              }
            />
          </SummaryTiles.Root>
        )}
      </QueryArea>
      <FactList
        align="start"
        items={[
          { id: "code", label: f("code"), value: <chakra.span fontFamily="mono">{m.code}</chakra.span> },
          { id: "phone", label: f("phone"), value: m.phone || none },
          { id: "email", label: f("email"), value: m.contactEmail || none },
          { id: "address", label: f("address"), value: m.address || none },
          { id: "note", label: f("note"), value: m.note || none },
          { id: "added", label: t("v2.manufacturers.detail.added"), value: added ? formatShortDate(added, lang) : none },
        ]}
      />
    </DetailPage.Panel>
  );
}
