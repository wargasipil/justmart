import { Code, ConnectError, createClient, type Interceptor } from "@connectrpc/connect";

import { CommonErrSchema } from "@gen/error_iface/v1/error_pb";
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
// drops the signed-in user, which sends the router back to /login. Its detail
// is why (card BF2): the account's password changed, the account was
// deactivated, or "" (the session just ran out).
export const SIGNED_OUT_EVENT = "justmart:signed-out";
export type SignOutReason = "password" | "disabled" | "";

// signOutReason reads why a refresh was refused: the server says
// "password_changed" when another session changed the password (or the owner
// set a new one / it was reset) and auth.account_disabled when the owner
// deactivated the account. Pure, tested in transport.test.ts.
export function signOutReason(err: unknown): SignOutReason {
  if (!(err instanceof ConnectError)) return "";
  if (err.code === Code.PermissionDenied && err.rawMessage === "auth.account_disabled") return "disabled";
  if (err.code === Code.Unauthenticated) {
    const d = err.findDetails(CommonErrSchema)[0];
    if (d?.error.case === "unauthenticated" && d.error.value.reason === "password_changed") return "password";
  }
  return "";
}

let lastReason: SignOutReason = "";

// A sign-out can happen before AuthProvider listens (the first call of a page
// load, e.g. the branding): it is kept until AuthProvider takes it.
let pendingSignOut: SignOutReason | null = null;
export function takeSignOut(): SignOutReason | null {
  const r = pendingSignOut;
  pendingSignOut = null;
  return r;
}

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
  lastReason = "";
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
  } catch (err) {
    lastReason = signOutReason(err);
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
      pendingSignOut = lastReason;
      window.dispatchEvent(new CustomEvent<SignOutReason>(SIGNED_OUT_EVENT, { detail: lastReason }));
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
