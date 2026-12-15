import { Stack, useBreakpointValue } from "@chakra-ui/react";
import { AppShell, DataTable, icons, PageHeader, SanSkeleton } from "@wargasipil/san-ui-kit";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import type { Manufacturer } from "@gen/inventory_iface/v1/manufacturer_pb";

import { QueryArea } from "../../app/QueryArea";
import { useAuth } from "../../lib/auth";
import { canManageProducts } from "../../lib/roles";
import { useArchiveMany, useRowActions } from "./actions";
import { columnsOf, type MfColumn } from "./columns";
import { ArchiveSelected, NoManufacturers } from "./parts/listParts";
import { ManufacturerDialog } from "./parts/ManufacturerDialog";
import { Pager } from "./parts/Pager";
import { FilterButton, FilterChips, type OptionalColumn, TableMenu } from "./parts/Toolbar";
import { PAGE_SIZE, useActiveCountQuery, useManufacturersQuery } from "./queries";
import { countText, useDebounced } from "./shared";

const skeleton = (
  <Stack gap="3">
    <SanSkeleton shape="line" w="40%" />
    <SanSkeleton shape="line" lines={8} />
  </Stack>
);

// ManufacturersList is /inventory/manufacturers, the kit example's list on
// the real API: the header with the active count and "Tambah Pabrik", search
// (server-side, code / name), Filter (show archived too), the "..." (columns),
// the open table; a row opens the manufacturer, its "..." holds the rest.
// Server-paginated, 25 a page, like the old pabrik list.
export default function ManufacturersList() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const canManage = canManageProducts(user?.role);
  const navigate = useNavigate();
  const phone = useBreakpointValue({ base: true, md: false }, { ssr: false }) ?? false;
  const lang = i18n.language.startsWith("en") ? "en" : "id";

  const [search, setSearch] = useState("");
  const query = useDebounced(search);
  const [archived, setArchived] = useState(false);
  const [pageOf, setPageOf] = useState({ key: "", page: 0 });
  // The page starts over whenever the search or the filter changes.
  const key = `${query}|${archived}`;
  const page = pageOf.key === key ? pageOf.page : 0;
  const list = useManufacturersQuery({ includeInactive: archived, query, page });
  const count = useActiveCountQuery();

  const [dialog, setDialog] = useState<{ open: boolean; editing?: Manufacturer }>({ open: false });
  const openAdd = canManage ? () => setDialog({ open: true }) : undefined;
  const actions = useRowActions(canManage, (m) => setDialog({ open: true, editing: m }));
  const archiveMany = useArchiveMany();
  const [hidden, setHidden] = useState<ReadonlySet<OptionalColumn>>(new Set());
  const columns = useMemo(() => columnsOf({ t, actions, hidden, phone }), [t, actions, hidden, phone]);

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
        <PageHeader.Title>{t("inventory.manufacturers.title")}</PageHeader.Title>
        {count.data !== undefined && (
          <PageHeader.Description>
            {t("v2.manufacturers.list.description", { n: countText(count.data, lang) })}
          </PageHeader.Description>
        )}
        {openAdd && (
          <PageHeader.Actions>
            <AppShell.PageActions
              main={{ value: "add", label: t("inventory.manufacturers.addTitle"), icon: <icons.add />, onSelect: openAdd }}
            />
          </PageHeader.Actions>
        )}
      </PageHeader.Root>

      <QueryArea query={list} skeleton={skeleton}>
        {(data) => {
          const active = new Set(data.rows.filter((m) => m.active).map((m) => m.id));
          return (
            <>
              <DataTable.Root<Manufacturer, MfColumn>
                rows={data.rows}
                columns={columns}
                rowKey={(m) => m.id}
                // Search runs on the server; the table only holds the box.
                search={() => true}
                query={search}
                onQueryChange={({ query: q }) => setSearch(q)}
                pageSize={PAGE_SIZE}
                selectable={canManage && !phone}
                onRowClick={actions.open}
                loading={list.isPlaceholderData}
                label={t("v2.manufacturers.list.tableLabel")}
              >
                <DataTable.Toolbar>
                  <DataTable.Search placeholder={t("inventory.manufacturers.searchPlaceholder")} />
                  <FilterButton archived={archived} onApply={setArchived} />
                  <DataTable.Actions>
                    {canManage && <DataTable.SelectionInfo />}
                    {canManage && <ArchiveSelected onArchive={(ids) => archiveMany(ids.filter((id) => active.has(id)))} />}
                    <TableMenu hidden={hidden} onToggle={toggleColumn} />
                  </DataTable.Actions>
                </DataTable.Toolbar>
                <FilterChips archived={archived} onClear={() => setArchived(false)} />
                <DataTable.Table empty={<NoManufacturers onAdd={openAdd} />} />
              </DataTable.Root>
              <Pager page={page} pageSize={PAGE_SIZE} total={data.total} onPageChange={(p) => setPageOf({ key, page: p })} />
            </>
          );
        }}
      </QueryArea>

      <ManufacturerDialog
        open={dialog.open}
        onOpenChange={({ open }) => setDialog((d) => ({ ...d, open }))}
        editing={dialog.editing}
        onSaved={(m) => {
          // As in the kit example: the saved manufacturer's page opens.
          setDialog({ open: false });
          navigate(`/inventory/manufacturers/${m.id}`);
        }}
      />
    </AppShell.Page>
  );
}
