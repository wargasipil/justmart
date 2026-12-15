import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { notify } from "@wargasipil/san-ui-kit";

import type { User } from "@gen/user_iface/v1/users_pb";

import { authClient } from "./clients";
import i18n from "./i18n";
import { ACCESS_KEY, REFRESH_KEY, SIGNED_OUT_EVENT, clearTokens } from "./transport";

export type AuthState = {
  user: User | null;
  // true while the stored session is checked on boot (Me).
  loading: boolean;
  login(email: string, password: string): Promise<void>;
  logout(): Promise<void>;
  refreshUser(): Promise<void>;
};

const AuthCtx = createContext<AuthState | null>(null);

// AuthContext is exported for tests and stories that provide a fixed user
// without the token round trip. App code uses AuthProvider + useAuth.
export const AuthContext = AuthCtx;

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(() => localStorage.getItem(ACCESS_KEY) !== null);

  useEffect(() => {
    if (localStorage.getItem(ACCESS_KEY) === null) return;
    let cancelled = false;
    authClient
      .me({})
      .then((res) => !cancelled && setUser(res.user ?? null))
      .catch(() => !cancelled && setUser(null))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, []);

  // The transport could not refresh an expired session: drop the user so the
  // router sends them to the sign-in page.
  useEffect(() => {
    const onSignedOut = () => {
      setUser(null);
      notify(i18n.t("v2.sessionEnded"), "info");
    };
    window.addEventListener(SIGNED_OUT_EVENT, onSignedOut);
    return () => window.removeEventListener(SIGNED_OUT_EVENT, onSignedOut);
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const res = await authClient.login({ email, password });
    if (!res.accessToken || !res.refreshToken) throw new Error("no token in response");
    localStorage.setItem(ACCESS_KEY, res.accessToken);
    localStorage.setItem(REFRESH_KEY, res.refreshToken);
    setUser(res.user ?? null);
  }, []);

  const refreshUser = useCallback(async () => {
    if (localStorage.getItem(ACCESS_KEY) === null) return;
    try {
      const res = await authClient.me({});
      setUser(res.user ?? null);
    } catch {
      // keep the current user; the transport handles a real auth failure
    }
  }, []);

  const logout = useCallback(async () => {
    const refreshToken = localStorage.getItem(REFRESH_KEY) ?? "";
    if (refreshToken) {
      try {
        await authClient.logout({ refreshToken });
      } catch {
        // best effort: the tokens are dropped either way
      }
    }
    clearTokens();
    setUser(null);
    // Nothing one user loaded may show for the next one on this device.
    queryClient.clear();
  }, [queryClient]);

  const value = useMemo<AuthState>(
    () => ({ user, loading, login, logout, refreshUser }),
    [user, loading, login, logout, refreshUser],
  );
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthCtx);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
