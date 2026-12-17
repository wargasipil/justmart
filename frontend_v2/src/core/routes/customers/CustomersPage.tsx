import { Button, useBreakpointValue } from "@chakra-ui/react";
import { AppShell, DataTable, EmptyState, icons, PageHeader, SearchInput } from "@wargasipil/san-ui-kit";
import { UserIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Customer } from "@gen/customer_iface/v1/customer_pb";

import { QueryArea } from "../../app/QueryArea";
import { useAuth } from "../../lib/auth";
import { hasRole, MANAGERS } from "../../lib/roles";
import { PAGE_SIZE } from "../suppliers/format";
import { Pager } from "../suppliers/parts/Pager";
import { TableSkeleton } from "../suppliers/parts/Skeletons";
import { ArchiveSelected, FilterButton, FilterChips } from "../suppliers/parts/Toolbar";
import { type CustColumn, columnsOf } from "./columns";
import { useCustomerList } from "./queries";
import { useCustomerActions } from "./useCustomerActions";

// CustomersPage is the customers list (Pelanggan, every role): the header with
// "Add customer" (CreateCustomer is open to every role), the toolbar (server
// search by name / phone, Filter "show archived"), the filter chip, then the
// open table, paged by the server. A row opens the customer. Edit and archive
// (OWNER + PHARMACIST RPCs) show only for those roles. On phones: cards.
export default function CustomersPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  // UpdateCustomer / ArchiveCustomer allow OWNER + PHARMACIST (customer.proto).
  const manage = hasRole(user?.role, MANAGERS);
  const phone = useBreakpointValue({ base: true, md: false }, { ssr: false }) ?? false;
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [archived, setArchived] = useState(false);
  const [page, setPage] = useState(0);
  const { actions, archiveMany, dialogs, add } = useCustomerActions();

  useEffect(() => {
    const h = setTimeout(() => {
      setQuery(search.trim());
      setPage(0);
    }, 250);
    return () => clearTimeout(h);
  }, [search]);

  const listQ = useCustomerList({ includeInactive: archived, query, page });
  const rows = listQ.data?.rows ?? [];
  const columns = useMemo(() => columnsOf({ t, actions, manage, phone }), [t, actions, manage, phone]);
  const applyArchived = (on: boolean) => {
    setArchived(on);
    setPage(0);
  };

  return (
    <AppShell.Page>
      <PageHeader.Root>
        <PageHeader.Title>{t("customers.title")}</PageHeader.Title>
        <PageHeader.Description>
          {listQ.data ? t("v2.customers.list.description", { count: listQ.data.total }) : t("v2.customers.list.descriptionPlain")}
        </PageHeader.Description>
        <PageHeader.Actions>
          <AppShell.PageActions main={{ value: "add", label: t("customers.addTitle"), icon: <icons.add />, onSelect: add }} />
        </PageHeader.Actions>
      </PageHeader.Root>

      <DataTable.Root<Customer, CustColumn>
        rows={rows}
        columns={columns}
        rowKey={(c) => c.id}
        pageSize={PAGE_SIZE}
        selectable={manage && !phone}
        onRowClick={actions.open}
        label={t("customers.title")}
      >
        <DataTable.Toolbar>
          <SearchInput
            size="sm"
            w={{ base: "full", md: "72" }}
            value={search}
            onValueChange={({ value }) => setSearch(value)}
            placeholder={t("v2.customers.list.searchPlaceholder")}
            aria-label={t("v2.customers.list.searchPlaceholder")}
          />
          <FilterButton archived={archived} onApply={applyArchived} title={t("v2.customers.list.filterTitle")} />
          {manage && (
            <DataTable.Actions>
              <DataTable.SelectionInfo />
              <ArchiveSelected onArchive={(ids) => archiveMany(ids.filter((id) => rows.find((c) => c.id === id)?.active))} />
            </DataTable.Actions>
          )}
        </DataTable.Toolbar>
        <FilterChips archived={archived} onClear={() => applyArchived(false)} />
        <QueryArea query={listQ} refreshing={listQ.isPlaceholderData} skeleton={<TableSkeleton />}>
          {() => (
            <DataTable.Table
              empty={
                <EmptyState.Root size="md">
                  <EmptyState.Indicator>
                    <UserIcon />
                  </EmptyState.Indicator>
                  {/* First day (no search, no filter): how to fill the list; otherwise what to change. */}
                  <EmptyState.Title>{query || archived ? t("common.noResults") : t("v2.customers.list.empty")}</EmptyState.Title>
                  <EmptyState.Description>
                    {query || archived ? t("v2.customers.list.emptyHint") : t("v2.customers.list.firstEmptyHint")}
                  </EmptyState.Description>
                  <EmptyState.Actions>
                    <Button colorPalette="brand" onClick={add}>
                      <icons.add />
                      {t("customers.addTitle")}
                    </Button>
                  </EmptyState.Actions>
                </EmptyState.Root>
              }
            />
          )}
        </QueryArea>
      </DataTable.Root>
      <Pager page={page} pageSize={PAGE_SIZE} total={listQ.data?.total ?? 0} onPageChange={setPage} />
      {dialogs}
    </AppShell.Page>
  );
}
