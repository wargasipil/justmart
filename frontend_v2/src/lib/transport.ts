import { Code, ConnectError, createClient, type Interceptor } from "@connectrpc/connect";
import { createConnectTransport } from "@connectrpc/connect-web";

import { AuthService } from "@gen/user_iface/v1/auth_pb";

import { announceMaintenance, isMaintenanceError } from "./maintenance";

// Same storage keys as the old frontend: both are served from one origin, so a
// user signed in to one is signed in to the other, and the active warehouse is
// shared too.
export const ACCESS_KEY = "justmart_access_token";
export const REFRESH_KEY = "justmart_refresh_token";
export const WAREHOUSE_KEY = "justmart_warehouse_id";

// Fired when the session can no longer be refreshed; AuthProvider listens and
// drops the signed-in user, which sends the router back to /login.
export const SIGNED_OUT_EVENT = "justmart:signed-out";

// Refresh goes through a transport WITHOUT the auth interceptor, so a failed
// refresh can never recurse into another refresh.
const refreshClient = createClient(AuthService, createConnectTransport({ baseUrl: "/api" }));

// One refresh at a time: concurrent requests on an expired token share it.
let refreshing: Promise<boolean> | null = null;

export function clearTokens() {
  localStorage.removeItem(ACCESS_KEY);
  localStorage.removeItem(REFRESH_KEY);
}

async function doRefresh(): Promise<boolean> {
  const refreshToken = localStorage.getItem(REFRESH_KEY);
  if (!refreshToken) return false;
  try {
    const res = await refreshClient.refresh({ refreshToken });
    if (!res.accessToken || !res.refreshToken) {
      clearTokens();
      return false;
    }
    localStorage.setItem(ACCESS_KEY, res.accessToken);
    localStorage.setItem(REFRESH_KEY, res.refreshToken);
    return true;
  } catch {
    clearTokens();
    return false;
  }
}

function tryRefresh(): Promise<boolean> {
  refreshing ??= doRefresh().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

// Adds the access token and the active warehouse to every call; on
// Unauthenticated it refreshes once and retries.
const authInterceptor: Interceptor = (next) => async (req) => {
  const token = localStorage.getItem(ACCESS_KEY);
  if (token) req.header.set("Authorization", `Bearer ${token}`);
  const warehouseId = localStorage.getItem(WAREHOUSE_KEY);
  // A call that names its own warehouse (lib/warehouse.ts warehouseCall)
  // keeps it; every other call gets the active one.
  if (warehouseId && !req.header.has("X-Warehouse-Id")) req.header.set("X-Warehouse-Id", warehouseId);
  try {
    return await next(req);
  } catch (err) {
    // A restore from backup is running: show the maintenance cover.
    if (isMaintenanceError(err)) announceMaintenance();
    const unauthenticated = err instanceof ConnectError && err.code === Code.Unauthenticated;
    if (!unauthenticated || !token || req.url.endsWith("/AuthService/Refresh")) throw err;
    if (!(await tryRefresh())) {
      window.dispatchEvent(new Event(SIGNED_OUT_EVENT));
      throw err;
    }
    const fresh = localStorage.getItem(ACCESS_KEY);
    if (fresh) req.header.set("Authorization", `Bearer ${fresh}`);
    return next(req);
  }
};

export const transport = createConnectTransport({
  baseUrl: "/api",
  interceptors: [authInterceptor],
});
