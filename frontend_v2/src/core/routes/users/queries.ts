import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";

import type { Role } from "@gen/auth_iface/v1/policy_pb";
import { AvatarVariant, type User } from "@gen/user_iface/v1/users_pb";

import { userClient, warehouseClient } from "../../lib/clients";
import { REFRESH_KEY } from "../../lib/transport";
import { outOfPackCounts } from "./outOfPack";

// The Users screen's server state. Every write here is OWNER-only on the
// server (proto allowed_roles), and the page itself is OWNER-only.

export const PAGE_SIZE = 25; // the old frontend's DEFAULT_PAGE_SIZE
const SCAN_SIZE = 100;

export const userKeys = {
  all: ["users"] as const,
  outOfPack: (roles: readonly Role[]) => ["users", "outOfPack", [...roles].sort()] as const,
  list: (page: number) => ["users", "list", page] as const,
  one: (id: string) => ["users", "one", id] as const,
  warehouses: (id: string) => ["users", "warehouses", id] as const,
  avatar: (id: string, version: number) => ["users", "avatar", id, version] as const,
  warehouseSearch: (query: string) => ["users", "warehouseSearch", query] as const,
};

// usersPage is one server page of the list (ListUsers: limit/offset -> total,
// oldest account first; the RPC has no search or filter).
export function useUsersPage(page: number) {
  return useQuery({
    queryKey: userKeys.list(page),
    queryFn: async () => {
      const res = await userClient.listUsers({ limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE });
      return { rows: res.users, total: res.total };
    },
    placeholderData: keepPreviousData,
  });
}

// useOutOfPackCount counts, per role, the ACTIVE users whose stored role this
// shop's pack does not have (a pharmacy's Apoteker left in a shop works as a
// Kasir; a Pelayan / Dapur outside a restaurant only reaches their profile)
// until the owner changes it. ListUsers has no role filter, so it walks the
// pages; a shop has a handful of accounts.
export function useOutOfPackCount(assignable: readonly Role[]) {
  return useQuery({
    queryKey: userKeys.outOfPack(assignable),
    queryFn: async () => {
      const all: { role: Role; active: boolean }[] = [];
      for (let offset = 0; ; offset += SCAN_SIZE) {
        const res = await userClient.listUsers({ limit: SCAN_SIZE, offset });
        all.push(...res.users);
        if (res.users.length === 0 || offset + SCAN_SIZE >= res.total) return outOfPackCounts(all, assignable);
      }
    },
  });
}

function cachedUser(qc: QueryClient, id: string): User | undefined {
  for (const [, data] of qc.getQueriesData<{ rows: User[] }>({ queryKey: ["users", "list"] })) {
    const hit = data?.rows.find((u) => u.id === id);
    if (hit) return hit;
  }
  return undefined;
}

// useUser reads one account. UserService has no GetUser (ResolveUsers carries
// no active flag or created date), so it walks ListUsers pages until the id
// shows up — a shop has a handful of staff accounts. A list page already in
// the cache answers at once.
export function useUser(id: string) {
  const qc = useQueryClient();
  return useQuery({
    queryKey: userKeys.one(id),
    queryFn: async (): Promise<User | null> => {
      for (let offset = 0; ; offset += SCAN_SIZE) {
        const res = await userClient.listUsers({ limit: SCAN_SIZE, offset });
        const hit = res.users.find((u) => u.id === id);
        if (hit) return hit;
        if (res.users.length === 0 || offset + SCAN_SIZE >= res.total) return null;
      }
    },
    initialData: () => cachedUser(qc, id),
    enabled: !!id,
  });
}

// useAvatar: the THUMB picture as a data URL; version 0 = no picture, no request.
export function useAvatar(userId: string, version: number) {
  return useQuery({
    queryKey: userKeys.avatar(userId, version),
    queryFn: async () => {
      const res = await userClient.getAvatar({ userId, variant: AvatarVariant.THUMB });
      return dataUrlFromBytes(res.imageData, res.contentType);
    },
    enabled: !!userId && version > 0,
    staleTime: Infinity,
    gcTime: 30 * 60_000,
    meta: { silentError: true },
  });
}

// Copied from the old frontend's lib/imageRenditions.ts.
function dataUrlFromBytes(bytes: Uint8Array, contentType: string): string {
  if (!bytes || bytes.length === 0) return "";
  let binary = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return `data:${contentType};base64,${btoa(binary)}`;
}

function useInvalidateUsers() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: userKeys.all });
}

export interface NewUser {
  email: string;
  name: string;
  password: string;
  role: Role;
}

// Saving forms show the server's field error themselves (silentError).
export function useCreateUser() {
  const done = useInvalidateUsers();
  return useMutation({
    mutationFn: async (u: NewUser) => (await userClient.createUser(u)).user,
    onSuccess: done,
    meta: { silentError: true },
  });
}

export function useUpdateRole() {
  const done = useInvalidateUsers();
  return useMutation({
    mutationFn: async (v: { userId: string; role: Role }) => (await userClient.updateUserRole(v)).user,
    onSuccess: done,
    meta: { silentError: true },
  });
}

export function useSetActive() {
  const done = useInvalidateUsers();
  return useMutation({
    mutationFn: async (v: { userId: string; active: boolean }) => (await userClient.setUserActive(v)).user,
    onSuccess: done,
    // the confirm dialog / the page reports a failure (no second toast)
    meta: { silentError: true },
  });
}

// The owner sets another person's password (no old password needed), as the
// old frontend's "Ubah kata sandi" on the users list.
export function useSetPassword() {
  return useMutation({
    // Ends the person's sessions (card BF2); this device's token only matters
    // when the owner sets their own password here, which keeps this session.
    mutationFn: (v: { userId: string; newPassword: string }) =>
      userClient.changePassword({ ...v, refreshToken: localStorage.getItem(REFRESH_KEY) ?? "" }),
    meta: { silentError: true },
  });
}

// A one-shot reset token the owner hands over out of band (24 h).
export function useIssueResetToken() {
  return useMutation({
    mutationFn: (userId: string) => userClient.issuePasswordResetToken({ userId }),
    // the confirm dialog reports a failure
    meta: { silentError: true },
  });
}

// --- the person's warehouses (gudang) ---------------------------------------

export function useUserWarehouses(userId: string) {
  return useQuery({
    queryKey: userKeys.warehouses(userId),
    queryFn: async () => {
      const res = await warehouseClient.listUserWarehouses({ userId, limit: SCAN_SIZE, offset: 0 });
      const byId = new Map(res.warehouses.map((w) => [w.id, w]));
      const rows = res.memberships.map((m) => ({ membership: m, warehouse: byId.get(m.warehouseId) }));
      return { rows, total: res.total };
    },
    enabled: !!userId,
  });
}

// Warehouses to grant, searched on the server (ListWarehouses query).
export function useWarehouseSearch(query: string, enabled: boolean) {
  return useQuery({
    queryKey: userKeys.warehouseSearch(query),
    queryFn: async () => (await warehouseClient.listWarehouses({ query, limit: 20, offset: 0 })).warehouses,
    enabled,
    placeholderData: keepPreviousData,
  });
}

function useWarehouseWrite<V>(fn: (v: V) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => qc.invalidateQueries({ queryKey: ["users", "warehouses"] }),
  });
}

export const useGrantWarehouse = () =>
  useWarehouseWrite((v: { userId: string; warehouseId: string }) =>
    warehouseClient.grantWarehouseAccess({ ...v, isDefault: false }),
  );
export const useRevokeWarehouse = () =>
  useWarehouseWrite((v: { userId: string; warehouseId: string }) => warehouseClient.revokeWarehouseAccess(v));
export const useSetDefaultWarehouse = () =>
  useWarehouseWrite((v: { userId: string; warehouseId: string }) => warehouseClient.setDefaultWarehouse(v));
