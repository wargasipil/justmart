import { Stack, useBreakpointValue } from "@chakra-ui/react";
import { AppShell, DataTable, icons, PageHeader, SanSkeleton, textMatch } from "@wargasipil/san-ui-kit";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import type { Category } from "@gen/inventory_iface/v1/category_pb";

import { QueryArea } from "../../app/QueryArea";
import { useAuth } from "../../lib/auth";
import { canManageProducts } from "../../lib/roles";
import { usePack } from "../../pack/active";
import { useCategoryActions } from "./actions";
import { type CatColumn, columnsOf, groupKeys } from "./columns";
import { CategoryDialog } from "./parts/CategoryDialog";
import { NoCategories, type OptionalColumn, TableMenu } from "./parts/menus";
import { useAllCategories } from "./queries";
import { type CategoryRow, rowsOf } from "./tree";

interface DialogState {
  open: boolean;
  editing?: Category;
  parent?: string;
}

const skeleton = (
  <Stack gap="3">
    <SanSkeleton shape="line" w="40%" />
    <SanSkeleton shape="line" lines={8} />
  </Stack>
);

// CategoriesList is /inventory/categories, the kit example's tree list on the
// real API: search, "..." (columns, active / archived view), the open table
// as a tree of groups and their sub-categories with each one's description
// and active product count (a group's includes its sub-categories'). No fast
// button on the rows; the row's "..." holds the rest. The whole set is one
// listCategories call (categories are a small bounded set).
export default function CategoriesList() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const canManage = canManageProducts(user?.role);
  const navigate = useNavigate();
  const phone = useBreakpointValue({ base: true, md: false }, { ssr: false }) ?? false;
  const q = useAllCategories();
  const list = useMemo(() => q.data ?? [], [q.data]);

  const [archived, setArchived] = useState(false);
  const [query, setQuery] = useState("");
  const [hidden, setHidden] = useState<ReadonlySet<OptionalColumn>>(new Set());
  // null = every group open (the start); then the groups the user left open.
  const [expanded, setExpanded] = useState<string[] | null>(null);
  const [dialog, setDialog] = useState<DialogState>({ open: false });

  const rows = useMemo(() => rowsOf(list, archived), [list, archived]);
  const openKeys = expanded ?? groupKeys(rows);
  // While searching the tree shows every group open, so their folders open too.
  const open = useMemo(() => new Set(query.trim() ? groupKeys(rows) : openKeys), [query, rows, openKeys]);
  const actions = useCategoryActions(list, canManage, {
    onEdit: (c) => setDialog({ open: true, editing: c }),
    onAddSub: (g) => setDialog({ open: true, parent: g.id }),
  });
  const rx = usePack().features.prescriptions;
  const columns = useMemo(() => columnsOf({ t, actions, hidden, open, phone, rx }), [t, actions, hidden, open, phone, rx]);
  const onAdd = canManage ? () => setDialog({ open: true }) : undefined;

  const toggleColumn = (c: OptionalColumn) =>
    setHidden((h) => {
      const next = new Set(h);
      if (next.has(c)) next.delete(c);
      else next.add(c);
      return next;
    });

  return (
    <AppShell.Page>
      <PageHeader.Root>
        <PageHeader.Title>{t("v2.nav.categories")}</PageHeader.Title>
        <PageHeader.Description>
          {t(archived ? "v2.categories.list.archivedDescription" : "v2.categories.list.description")}
        </PageHeader.Description>
        {onAdd && (
          <PageHeader.Actions>
            <AppShell.PageActions main={{ value: "add", label: t("v2.categories.list.add"), icon: <icons.add />, onSelect: onAdd }} />
          </PageHeader.Actions>
        )}
      </PageHeader.Root>

      <QueryArea query={q} skeleton={skeleton}>
        {() => (
          <DataTable.Root<CategoryRow, CatColumn>
            rows={rows}
            columns={columns}
            rowKey={(r) => r.c.id}
            defaultSort={{ key: "name" }}
            tree={{ parentOf: (r) => r.c.parentId || null, expanded: openKeys, onExpandedChange: setExpanded }}
            search={textMatch((r) => [r.c.name, r.c.note])}
            query={query}
            onQueryChange={({ query: next }) => setQuery(next)}
            onRowClick={(r) => actions.open(r.c)}
            label={t("v2.categories.list.tableLabel")}
          >
            <DataTable.Toolbar>
              <DataTable.Search placeholder={t("v2.categories.list.searchPlaceholder")} />
              <DataTable.Actions>
                <TableMenu hidden={hidden} onToggleColumn={toggleColumn} archived={archived} onArchivedChange={setArchived} />
              </DataTable.Actions>
            </DataTable.Toolbar>
            <DataTable.Table empty={<NoCategories archived={archived} onAdd={onAdd} />} />
            <DataTable.Pagination />
          </DataTable.Root>
        )}
      </QueryArea>

      <CategoryDialog
        open={dialog.open}
        onOpenChange={({ open: o }) => setDialog((d) => ({ ...d, open: o }))}
        list={list}
        editing={dialog.editing}
        parent={dialog.parent}
        onSaved={(c) => {
          // As in the kit example: the saved category's page opens.
          setDialog({ open: false });
          navigate(`/inventory/categories/${c.id}`);
        }}
      />
    </AppShell.Page>
  );
}
