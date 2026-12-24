import { HStack, Stack } from "@chakra-ui/react";
import {
  AppShell,
  type DetailActions,
  type DetailTabTree,
  DetailPage,
  EmptyState,
  icons,
  SanIcon,
  SanSkeleton,
  StatusBadge,
} from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";
import { ArchiveIcon, ArchiveRestoreIcon, FolderIcon, FolderPlusIcon, FolderTreeIcon, LayoutGridIcon, PackageIcon, TagIcon } from "lucide-react";
import { type MouseEvent, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router";

import type { Category } from "@gen/inventory_iface/v1/category_pb";

import { QueryArea } from "../../app/QueryArea";
import { useAuth } from "../../lib/auth";
import { canManageProducts } from "../../lib/roles";
import { usePack } from "../../pack/active";
import { type RowActions, useCategoryActions } from "./actions";
import { CategoryDialog } from "./parts/CategoryDialog";
import { SubsPanel, SummaryPanel } from "./parts/panels";
import { ProductsPanel } from "./parts/ProductsPanel";
import { useAllCategories } from "./queries";
import { countOf, isGroup, rowsOf, subsOf } from "./tree";
import { DOCUMENT_WIDTH } from "../../app/pageWidth";

const LIST = "/products/categories";

// tabsOf: the summary, then the Contents group with the products and, on a
// group, its sub-categories (two levels only).
function tabsOf(t: TFunction, products: number, subs: number | null): DetailTabTree {
  return [
    { value: "summary", label: t("v2.categories.detail.summary"), icon: <LayoutGridIcon /> },
    {
      label: t("v2.categories.detail.contents"),
      tabs: [
        { value: "products", label: t("v2.categories.detail.products"), icon: <PackageIcon />, count: products },
        ...(subs === null ? [] : [{ value: "subs", label: t("v2.categories.detail.subs"), icon: <FolderTreeIcon />, count: subs }]),
      ],
    },
  ];
}

// headerActions (managers only): Edit is the solid main action; Add
// sub-category (groups only) and Archive (red, last) sit in "..."; an
// archived category offers only Restore.
function headerActions(t: TFunction, c: Category, a: RowActions): DetailActions | undefined {
  if (!a.edit) return undefined;
  if (!c.active) {
    return { more: [{ value: "restore", label: t("common.unarchive"), icon: <ArchiveRestoreIcon />, onSelect: () => a.restore?.(c) }] };
  }
  return {
    main: { value: "edit", label: t("common.edit"), icon: <icons.edit />, onSelect: () => a.edit?.(c) },
    more: [
      ...(isGroup(c) ? [{ value: "addSub", label: t("v2.categories.row.addSub"), icon: <FolderPlusIcon />, onSelect: () => a.addSub?.(c) }] : []),
      { value: "archive", label: t("common.archive"), icon: <ArchiveIcon />, destructive: true, onSelect: () => a.archive?.(c) },
    ],
  };
}

// CategoryDetail is /products/categories/:id (kit guidelines section 5,
// "Detail pages"): the header (a folder for a group, a tag for a
// sub-category, "Perlu resep" in amber when marked, "Sub-kategori dari ..." or
// "Golongan · N sub-kategori"), the rail and the tab's panel.
export default function CategoryDetail() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const q = useAllCategories();
  const toList = () => navigate(LIST);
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
        {(list) => <Detail key={id} list={list} c={list.find((x) => x.id === id)} />}
      </QueryArea>
    </AppShell.Page>
  );
}

function Detail({ list, c }: { list: readonly Category[]; c?: Category }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const rx = usePack().features.prescriptions;
  const [tab, setTab] = useState("summary");
  const [dialog, setDialog] = useState<{ open: boolean; editing?: Category; parent?: string }>({ open: false });
  const actions = useCategoryActions(list, canManageProducts(user?.role), {
    onEdit: (x) => setDialog({ open: true, editing: x }),
    onAddSub: (g) => setDialog({ open: true, parent: g.id }),
    // As in the kit example: an archived category's page closes.
    afterArchive: () => navigate(LIST),
  });
  const subs = useMemo(() => (c ? subsOf(list, c.id) : []), [list, c]);
  const subRows = useMemo(() => (c ? rowsOf(list).filter((r) => r.c.parentId === c.id) : []), [list, c]);

  if (!c) {
    return (
      <EmptyState.Root size="md">
        <EmptyState.Indicator>
          <FolderIcon />
        </EmptyState.Indicator>
        <EmptyState.Title>{t("v2.categories.detail.notFound")}</EmptyState.Title>
        <EmptyState.Description>{t("v2.categories.detail.notFoundHint")}</EmptyState.Description>
      </EmptyState.Root>
    );
  }

  const group = isGroup(c);
  const parent = list.find((p) => p.id === c.parentId);
  const count = countOf(list, c);
  const open = (id: string) => navigate(`${LIST}/${id}`);
  const back = {
    label: t("v2.nav.categories"),
    href: LIST,
    onClick: (e: MouseEvent) => {
      e.preventDefault();
      navigate(LIST);
    },
  };
  const marked = rx && c.prescriptionOnly;
  const status =
    marked || !c.active ? (
      <HStack gap="2">
        {marked && <StatusBadge status="warning" label={t("v2.categories.rx")} />}
        {!c.active && <StatusBadge status="skipped" label={t("common.archived")} />}
      </HStack>
    ) : undefined;

  return (
    <DetailPage.Root tabs={tabsOf(t, count, group ? subs.length : null)} value={tab} onValueChange={({ value }) => setTab(value)}>
      <DetailPage.Header
        back={back}
        media={<SanIcon icon={group ? FolderIcon : TagIcon} size="lg" color="brand.fg" />}
        title={c.name}
        status={status}
        subtitle={
          parent
            ? t("v2.categories.detail.subOf", { parent: parent.name })
            : t("v2.categories.detail.groupLine", { count: subs.length })
        }
        actions={headerActions(t, c, actions)}
      />
      <DetailPage.Tabs>
        <SummaryPanel c={c} parent={parent} count={count} subs={subs.length} onOpenParent={open} />
        <ProductsPanel c={c} subs={subs} />
        {group && (
          <SubsPanel
            group={c}
            subs={subRows}
            onOpen={(s) => open(s.id)}
            onAddSub={actions.addSub && c.active ? () => actions.addSub?.(c) : undefined}
          />
        )}
      </DetailPage.Tabs>
      <CategoryDialog
        open={dialog.open}
        onOpenChange={({ open: o }) => setDialog((d) => ({ ...d, open: o }))}
        list={list}
        editing={dialog.editing}
        parent={dialog.parent}
        onSaved={(saved) => {
          setDialog({ open: false });
          if (saved.id !== c.id) open(saved.id);
        }}
      />
    </DetailPage.Root>
  );
}
