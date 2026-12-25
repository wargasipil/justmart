import { Button, Stack, useBreakpointValue } from "@chakra-ui/react";
import { AppShell, DataTable, EmptyState, icons, PageHeader, SanSkeleton, useT, WarningBar } from "@wargasipil/san-ui-kit";
import { UsersIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router";

import type { User } from "@gen/user_iface/v1/users_pb";

import { QueryArea } from "../../app/QueryArea";
import { usePack } from "../../pack/active";
import { columnsOf, type UserColumn } from "./columns";
import { outOfPackLines } from "./outOfPack";
import { ServerPager } from "./parts/ServerPager";
import { PAGE_SIZE, useOutOfPackCount, useUsersPage } from "./queries";
import { useUserActions } from "./useUserActions";
import { roleName } from "./words";

// UsersPage is /users (OWNER only, gated by the router): the page header with
// the count and "Tambah pengguna", then the open table of staff accounts,
// server-paged (ListUsers, oldest first). A row opens the person. The kit
// example's search, filter (role / branch / status), column menu and export
// are left out: ListUsers takes no query or filter.
export default function UsersPage() {
  const { t } = useTranslation();
  const { lang } = useT();
  const phone = useBreakpointValue({ base: true, md: false }, { ssr: false }) ?? false;
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number(params.get("page")) || 1);
  const query = useUsersPage(page);
  const { actions, dialogs } = useUserActions();
  // Users still holding a role this shop's pack does not have: one line per
  // role, naming it and what the account can do until it is changed (card BF2).
  const pack = usePack();
  const outOfPack = outOfPackLines(useOutOfPackCount(pack.roles.assignable).data ?? [], pack.roles.aliases).map((l) => ({
    id: l.id,
    severity: "soon" as const,
    text: t(`v2.users.${l.key}`, { count: l.count, role: roleName(t, l.role), alias: l.alias !== undefined ? roleName(t, l.alias) : "" }),
  }));
  // One server page in the table: sorting it would only sort that page, so
  // the columns do not sort (the server lists the oldest account first).
  const columns = columnsOf(t, lang, actions, phone).map((c) => ({ ...c, sortable: false }));

  const setPage = (p: number) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      if (p <= 1) next.delete("page");
      else next.set("page", String(p));
      return next;
    });

  return (
    <AppShell.Page>
      <PageHeader.Root>
        <PageHeader.Title>{t("users.title")}</PageHeader.Title>
        <PageHeader.Description>
          {query.data ? t("v2.users.description", { count: query.data.total }) : t("users.description")}
        </PageHeader.Description>
        <PageHeader.Actions>
          <AppShell.PageActions main={{ value: "add", label: t("v2.users.add"), icon: <icons.add />, onSelect: actions.add }} />
        </PageHeader.Actions>
      </PageHeader.Root>

      {outOfPack.length > 0 && <WarningBar mb="4" items={outOfPack} />}

      <QueryArea query={query} skeleton={<ListSkeleton />}>
        {(data) => (
          <>
            <DataTable.Root<User, UserColumn>
              rows={data.rows}
              columns={columns}
              rowKey={(u) => u.id}
              pageSize={PAGE_SIZE}
              loading={query.isPlaceholderData}
              onRowClick={actions.open}
              label={t("users.title")}
            >
              <DataTable.Table empty={<NoUsers onAdd={actions.add} />} />
            </DataTable.Root>
            <ServerPager page={page} pageSize={PAGE_SIZE} total={data.total} onPageChange={setPage} />
          </>
        )}
      </QueryArea>
      {dialogs}
    </AppShell.Page>
  );
}

function ListSkeleton() {
  return (
    <Stack gap="3">
      {Array.from({ length: 6 }, (_, i) => (
        <SanSkeleton key={i} shape="line" h="10" />
      ))}
    </Stack>
  );
}

function NoUsers({ onAdd }: { onAdd(): void }) {
  const { t } = useTranslation();
  return (
    <EmptyState.Root size="md">
      <EmptyState.Indicator>
        <UsersIcon />
      </EmptyState.Indicator>
      <EmptyState.Title>{t("v2.users.empty")}</EmptyState.Title>
      <EmptyState.Description>{t("v2.users.emptyHint")}</EmptyState.Description>
      <EmptyState.Actions>
        <Button colorPalette="brand" onClick={onAdd}>
          <icons.add />
          {t("v2.users.add")}
        </Button>
      </EmptyState.Actions>
    </EmptyState.Root>
  );
}
