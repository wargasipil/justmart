import { LoadingArea, SanSkeleton, useLoadingState } from "@wargasipil/san-ui-kit";
import { Stack } from "@chakra-ui/react";
import { Navigate, Outlet, useLocation } from "react-router";

import { useAuth } from "../lib/auth";
import { NoAccess } from "../routes/StatusPages";
import { usePack } from "../pack/active";
import { canOpen } from "./menu";
import { pagesOf, type PageKey } from "./pages";
import { SessionWarehouse } from "./WarehouseSwitch";

// RequireAuth guards every signed-in route. While the stored session is
// checked (Me) it shows a skeleton by the kit's timing; without a user it goes
// to /login and comes back to the same address after signing in.
export function RequireAuth() {
  const { user, loading } = useAuth();
  const location = useLocation();
  const view = useLoadingState(loading);

  if (loading) {
    return view.show ? (
      <LoadingArea slow={view.slow} p="6">
        <Stack gap="4" maxW="960px">
          <SanSkeleton shape="line" w="40%" h="8" />
          <SanSkeleton shape="block" h="40" />
        </Stack>
      </LoadingArea>
    ) : null;
  }
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  return (
    <>
      <SessionWarehouse />
      <Outlet />
    </>
  );
}

// RequirePage is the role gate of one page, from the same list the menu uses.
// The backend's proto role rules stay the real enforcement. A full-screen work
// route (the Kasir) sits outside the Shell, where the "no access" page cannot
// draw: a role that may not open it goes home instead (a restaurant's Pelayan
// typing /pos lands on Meja).
export function RequirePage({ page, work = false }: { page: PageKey; work?: boolean }) {
  const { user } = useAuth();
  const pack = usePack();
  if (canOpen(pagesOf(pack)[page], user?.role, pack)) return <Outlet />;
  return work ? <Navigate to="/" replace /> : <NoAccess />;
}
