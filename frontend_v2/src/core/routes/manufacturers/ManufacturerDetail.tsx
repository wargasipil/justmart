import { chakra, Stack } from "@chakra-ui/react";
import {
  AppShell,
  type DetailActions,
  type DetailTabTree,
  DetailPage,
  EmptyState,
  icons,
  SanSkeleton,
} from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";
import { ArchiveIcon, ArchiveRestoreIcon, FactoryIcon, LayoutGridIcon, PackageIcon } from "lucide-react";
import { type MouseEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router";

import type { Manufacturer } from "@gen/inventory_iface/v1/manufacturer_pb";

import { QueryArea } from "../../app/QueryArea";
import { useAuth } from "../../lib/auth";
import { canManageProducts } from "../../lib/roles";
import { type RowActions, useRowActions } from "./actions";
import { statusBadge } from "./columns";
import { initialsOf } from "./form";
import { ManufacturerDialog } from "./parts/ManufacturerDialog";
import { ProductsPanel } from "./parts/ProductsPanel";
import { SummaryPanel } from "./parts/SummaryPanel";
import { useManufacturerQuery, useProductCounts } from "./queries";
import { DOCUMENT_WIDTH } from "../../app/pageWidth";

const LIST = "/inventory/manufacturers";

// The tabs (Detail pages rules 2 and 3): the summary, then the Catalog group
// with the products and their (active) count.
const tabsOf = (t: TFunction, count?: number): DetailTabTree => [
  { value: "summary", label: t("v2.manufacturers.detail.summary"), icon: <LayoutGridIcon /> },
  {
    label: t("v2.manufacturers.detail.catalog"),
    tabs: [{ value: "products", label: t("v2.manufacturers.detail.products"), icon: <PackageIcon />, count }],
  },
];

// The header's actions (Detail pages rule 1), managers only: Edit is the solid
// main action; Archive sits in "...", red (it asks first); an archived
// manufacturer offers Restore there instead.
function actionsOf(t: TFunction, m: Manufacturer, a: RowActions): DetailActions | undefined {
  if (!a.edit) return undefined;
  return {
    main: { value: "edit", label: t("common.edit"), icon: <icons.edit />, onSelect: () => a.edit?.(m) },
    more: m.active
      ? [{ value: "archive", label: t("common.archive"), icon: <ArchiveIcon />, destructive: true, onSelect: () => a.archive?.(m) }]
      : [{ value: "restore", label: t("common.unarchive"), icon: <ArchiveRestoreIcon />, onSelect: () => a.restore?.(m) }],
  };
}

// ManufacturerDetail is /inventory/manufacturers/:id (kit guidelines section
// 5, "Detail pages"): the header, the rail (chips on phones), the tab's panel.
export default function ManufacturerDetail() {
  const { t } = useTranslation();
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const q = useManufacturerQuery(id);
  const counts = useProductCounts(id);
  const [tab, setTab] = useState("summary");
  const [editing, setEditing] = useState(false);
  const actions = useRowActions(canManageProducts(user?.role), () => setEditing(true));
  const toList = () => navigate(LIST);
  const back = {
    label: t("inventory.manufacturers.title"),
    href: LIST,
    onClick: (e: MouseEvent) => {
      e.preventDefault();
      toList();
    },
  };

  return (
    <AppShell.Page width={DOCUMENT_WIDTH} back={{ onClick: toList }}>
      <QueryArea
        query={q}
        skeleton={
          <Stack gap="4">
            <SanSkeleton shape="line" w="50%" h="8" />
            <SanSkeleton shape="line" lines={6} />
          </Stack>
        }
      >
        {(m) =>
          m ? (
            <DetailPage.Root tabs={tabsOf(t, counts.data?.active)} value={tab} onValueChange={({ value }) => setTab(value)}>
              <DetailPage.Header
                back={back}
                media={
                  <chakra.span fontWeight="bold" textStyle="lg">
                    {initialsOf(m.name)}
                  </chakra.span>
                }
                title={m.name}
                status={statusBadge(m, t)}
                subtitle={m.code}
                actions={actionsOf(t, m, actions)}
              />
              <DetailPage.Tabs>
                <SummaryPanel m={m} />
                <ProductsPanel m={m} />
              </DetailPage.Tabs>
              <ManufacturerDialog
                open={editing}
                onOpenChange={({ open }) => setEditing(open)}
                editing={m}
                onSaved={() => setEditing(false)}
              />
            </DetailPage.Root>
          ) : (
            <EmptyState.Root size="md">
              <EmptyState.Indicator>
                <FactoryIcon />
              </EmptyState.Indicator>
              <EmptyState.Title>{t("v2.manufacturers.detail.notFound")}</EmptyState.Title>
              <EmptyState.Description>{t("v2.manufacturers.detail.notFoundHint")}</EmptyState.Description>
            </EmptyState.Root>
          )
        }
      </QueryArea>
    </AppShell.Page>
  );
}
