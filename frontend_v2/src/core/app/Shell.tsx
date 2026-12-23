import type { MouseEvent } from "react";
import { HStack } from "@chakra-ui/react";
import { AppShell } from "@wargasipil/san-ui-kit";
import { notify } from "../lib/notify";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Outlet, useLocation, useNavigate } from "react-router";

import { useAuth } from "../lib/auth";
import { displayName, roleKey } from "../lib/roles";
import { usePack } from "../pack/active";
import { useAppTitle } from "../queries/settings";
import { AppIcon } from "./AppIcon";
import { Bell } from "./Bell";
import { WarehouseSwitch } from "./WarehouseSwitch";
import { buildMenu } from "./menu";
import { PAGES, pageFor, pagesOf } from "./pages";

// Shell is the app around every signed-in page (kit layout rules): sidebar on
// desktop, the thin top bar with the app icon, and on phones the three-item
// bottom bar with the menu drawer. One menu tree, built for the user's role
// and the shop's business pack, drives the sidebar and the drawer.
//
// Menu links are real hrefs (middle click works); a plain click is turned into
// a client-side navigation, so the app never reloads.
export function Shell() {
  const { t } = useTranslation();
  const { user, logout } = useAuth();
  const pack = usePack();
  const appTitle = useAppTitle();
  const navigate = useNavigate();
  const { pathname } = useLocation();

  const pages = useMemo(() => pagesOf(pack), [pack]);
  const menu = useMemo(() => buildMenu(t, { role: user?.role, pack }), [t, user?.role, pack]);
  const current = pageFor(pages, pathname);

  const go = (event: MouseEvent<HTMLElement>, to: string) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button === 1) return;
    event.preventDefault();
    if (to !== pathname) navigate(to);
  };

  return (
    <AppShell.Root
      menu={menu}
      value={current ? pages[current].path : undefined}
      onValueChange={({ value, event }) => go(event, value)}
      sidebarStorageKey="justmart_sidebar"
      account={
        user
          ? {
              name: displayName(user),
              subtitle: `${t(`dashboard.roles.${roleKey(user.role)}`)} · ${appTitle}`,
              href: PAGES.profile.path,
              onOpen: ({ event }) => go(event, PAGES.profile.path),
              onSignOut: async () => {
                await logout();
                notify(t("v2.signedOut"), "success");
                navigate("/login", { replace: true });
              },
            }
          : undefined
      }
    >
      <AppShell.TopBar
        brand={
          <AppShell.Brand icon={<AppIcon />} href="/" onClick={(e) => go(e, "/")}>
            {appTitle}
          </AppShell.Brand>
        }
        notifications={
          // The active warehouse sits beside the bell: on phones too (the
          // kit's notifications slot is the one phone top-bar spot it keeps).
          <HStack gap={{ base: "1", md: "2" }}>
            <WarehouseSwitch />
            <Bell />
          </HStack>
        }
      />
      <AppShell.Sidebar />
      <AppShell.Main>
        <Outlet />
      </AppShell.Main>
      <AppShell.BottomBar />
    </AppShell.Root>
  );
}
