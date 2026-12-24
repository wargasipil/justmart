import { chakra } from "@chakra-ui/react";
import { AppShell, DetailPage, EmptyState, SanSkeleton } from "@wargasipil/san-ui-kit";
import { UserXIcon } from "lucide-react";
import type { MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams, useSearchParams } from "react-router";

import { QueryArea } from "../../app/QueryArea";
import { headerActions, tabsOf } from "./detail";
import { AccessPanel } from "./parts/AccessPanel";
import { UserPicture, UserStatusBadge } from "./parts/Identity";
import { PasswordPanel } from "./parts/PasswordPanel";
import { SummaryPanel } from "./parts/SummaryPanel";
import { WarehousesPanel } from "./parts/WarehousesPanel";
import { useUser, useUserWarehouses } from "./queries";
import { useUserActions } from "./useUserActions";
import { nameOf, roleName } from "./words";
import { DOCUMENT_WIDTH } from "../../app/pageWidth";

const TABS = ["summary", "access", "warehouses", "password"];

// UserDetailPage is /users/:id: the header (picture, name with Aktif /
// Tidak aktif, "role · email"; Ubah peran, Ubah kata sandi, "..."), then the
// rail tabs Ringkasan, and under Akses: Peran & akses, Gudang, Kata sandi.
// The tab is in the URL (?tab=) so a reload keeps it.
export default function UserDetailPage() {
  const { t } = useTranslation();
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = TABS.includes(params.get("tab") ?? "") ? params.get("tab")! : "summary";
  const query = useUser(id);
  const warehouses = useUserWarehouses(id);
  const { actions, dialogs } = useUserActions();
  const back = () => navigate("/users");

  const setTab = (value: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value === "summary") next.delete("tab");
        else next.set("tab", value);
        return next;
      },
      { replace: true },
    );

  return (
    <AppShell.Page width={DOCUMENT_WIDTH} back={{ onClick: back }}>
      <QueryArea query={query} skeleton={<DetailSkeleton />}>
        {(u) =>
          !u ? (
            <NotFound />
          ) : (
            <DetailPage.Root tabs={tabsOf(t, warehouses.data?.total)} value={tab} onValueChange={({ value }) => setTab(value)}>
              <DetailPage.Header
                back={{
                  label: t("users.title"),
                  href: "/users",
                  onClick: (e: MouseEvent) => {
                    e.preventDefault();
                    back();
                  },
                }}
                media={<UserPicture u={u} size="lg" />}
                title={nameOf(u)}
                status={<UserStatusBadge active={u.active} />}
                subtitle={[roleName(t, u.role), u.email].join(" · ")}
                actions={headerActions(t, u, actions)}
              />
              <DetailPage.Tabs>
                <SummaryPanel u={u} warehouses={warehouses} />
                <AccessPanel u={u} />
                <WarehousesPanel u={u} query={warehouses} />
                <PasswordPanel u={u} actions={actions} />
              </DetailPage.Tabs>
            </DetailPage.Root>
          )
        }
      </QueryArea>
      {dialogs}
    </AppShell.Page>
  );
}

function DetailSkeleton() {
  return (
    <chakra.div display="flex" flexDirection="column" gap="4">
      <chakra.div display="flex" gap="3" alignItems="center">
        <SanSkeleton shape="block" boxSize="14" />
        <SanSkeleton shape="line" lines={2} flex="1" />
      </chakra.div>
      <SanSkeleton shape="block" h="40" />
    </chakra.div>
  );
}

function NotFound() {
  const { t } = useTranslation();
  return (
    <EmptyState.Root size="md">
      <EmptyState.Indicator>
        <UserXIcon />
      </EmptyState.Indicator>
      <EmptyState.Title>{t("v2.users.notFound")}</EmptyState.Title>
      <EmptyState.Description>{t("v2.users.notFoundHint")}</EmptyState.Description>
    </EmptyState.Root>
  );
}
