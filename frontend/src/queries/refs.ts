import { useMemo } from "react";
import { type QueryClient, useQuery } from "@tanstack/react-query";

import {
  batchClient,
  customerClient,
  financeClient,
  productClient,
  manufacturerClient,
  supplierClient,
  userClient,
} from "../lib/clients";
import type { ProductRef } from "../gen/inventory_iface/v1/product_pb";
import type { ManufacturerRef } from "../gen/inventory_iface/v1/manufacturer_pb";
import type { SupplierRef } from "../gen/inventory_iface/v1/supplier_pb";
import type { BatchRef } from "../gen/inventory_iface/v1/batch_pb";
import type { CustomerRef } from "../gen/customer_iface/v1/customer_pb";
import type { UserRef } from "../gen/user_iface/v1/users_pb";
import type { FinancialAccountRef } from "../gen/finance_iface/v1/finance_pb";

// Resolve-by-IDs name lookups (HARD RULE). A page collects the referenced IDs on
// its current page and calls Resolve<Domain>(ids) to build an id → ref map for
// display. This is bounded by page size — NOT a full-list useAll*Query() preload.
// While resolving / for a genuinely missing id, render `map.get(id)?.name ?? "—"`
// (never a raw ID).

// cleanIds trims blanks, dedupes, and sorts so the query key is stable regardless
// of the order the page collected the ids in (so [a,b] and [b,a] share a cache entry).
function cleanIds(ids: string[]): string[] {
  return Array.from(new Set(ids.filter((id) => !!id))).sort();
}

function useRefs<T extends { id: string }>(
  domain: string,
  ids: string[],
  fetcher: (ids: string[]) => Promise<T[]>,
): Map<string, T> {
  const cleaned = useMemo(() => cleanIds(ids), [ids]);
  const q = useQuery({
    queryKey: [domain, cleaned],
    queryFn: () => fetcher(cleaned),
    enabled: cleaned.length > 0,
    staleTime: 60_000,
  });
  return useMemo(() => {
    const m = new Map<string, T>();
    for (const r of q.data ?? []) m.set(r.id, r);
    return m;
  }, [q.data]);
}

// The fetchers the hooks below AND prefetchRefs share, so a prefetch lands in the
// very cache entry the hook reads (same key, same answer).
async function fetchProductRefs(ids: string[]): Promise<ProductRef[]> {
  return (await productClient.resolveProducts({ ids })).products;
}

async function fetchCustomerRefs(ids: string[]): Promise<CustomerRef[]> {
  return (await customerClient.resolveCustomers({ ids })).customers;
}

async function fetchUserRefs(ids: string[]): Promise<UserRef[]> {
  return (await userClient.resolveUsers({ ids })).users;
}

async function fetchAccountRefs(ids: string[]): Promise<FinancialAccountRef[]> {
  return (await financeClient.resolveAccounts({ ids })).accounts;
}

export function useProductRefs(ids: string[]): Map<string, ProductRef> {
  return useRefs("productRefs", ids, fetchProductRefs);
}

export function useSupplierRefs(ids: string[]): Map<string, SupplierRef> {
  return useRefs("supplierRefs", ids, async (i) => {
    const res = await supplierClient.resolveSuppliers({ ids: i });
    return res.suppliers;
  });
}

export function useManufacturerRefs(ids: string[]): Map<string, ManufacturerRef> {
  return useRefs("manufacturerRefs", ids, async (i) => {
    const res = await manufacturerClient.resolveManufacturers({ ids: i });
    return res.manufacturers;
  });
}

export function useCustomerRefs(ids: string[]): Map<string, CustomerRef> {
  return useRefs("customerRefs", ids, fetchCustomerRefs);
}

export function useBatchRefs(ids: string[]): Map<string, BatchRef> {
  return useRefs("batchRefs", ids, async (i) => {
    const res = await batchClient.resolveBatches({ ids: i });
    return res.batches;
  });
}

export function useUserRefs(ids: string[]): Map<string, UserRef> {
  return useRefs("userRefs", ids, fetchUserRefs);
}

// Keuangan account names (statement counter-accounts, report rows, a PO's
// payment history, a warehouse's takings accounts). ResolveAccounts includes
// archived accounts, so history keeps its names after an account is retired.
export function useAccountRefs(ids: string[]): Map<string, FinancialAccountRef> {
  return useRefs("accountRefs", ids, fetchAccountRefs);
}

// The domains whose names an analytics report's rows are (one per id group).
export type RefDomain = "product" | "user" | "customer" | "account";

const PREFETCH: Record<RefDomain, [string, (ids: string[]) => Promise<{ id: string }[]>]> = {
  product: ["productRefs", fetchProductRefs],
  user: ["userRefs", fetchUserRefs],
  customer: ["customerRefs", fetchCustomerRefs],
  account: ["accountRefs", fetchAccountRefs],
};

// Start resolving names before anything renders them: the analytics report
// calls this the moment its search returns a page's keys, so the names load
// beside the figures instead of after them. The matching use*Refs hook then
// reads the same cache entry. Blank ids (the walk-in customer row "") are
// dropped, as the hooks drop them.
export function prefetchRefs(qc: QueryClient, domain: RefDomain, ids: string[]): void {
  const cleaned = cleanIds(ids);
  if (cleaned.length === 0) return;
  const [key, fetcher] = PREFETCH[domain];
  void qc.prefetchQuery({ queryKey: [key, cleaned], queryFn: () => fetcher(cleaned), staleTime: 60_000 });
}

// Imperative resolve-by-IDs for one-shot needs (e.g. CSV export): dedupe, chunk
// to the backend's 500-id cap, and merge into an id → ref Map. Not hooks.
function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

export async function resolveSupplierMap(ids: string[]): Promise<Map<string, SupplierRef>> {
  const map = new Map<string, SupplierRef>();
  for (const group of chunk(cleanIds(ids), 500)) {
    const res = await supplierClient.resolveSuppliers({ ids: group });
    for (const r of res.suppliers) map.set(r.id, r);
  }
  return map;
}

export async function resolveBatchMap(ids: string[]): Promise<Map<string, BatchRef>> {
  const map = new Map<string, BatchRef>();
  for (const group of chunk(cleanIds(ids), 500)) {
    const res = await batchClient.resolveBatches({ ids: group });
    for (const r of res.batches) map.set(r.id, r);
  }
  return map;
}

export async function resolveUserMap(ids: string[]): Promise<Map<string, UserRef>> {
  const map = new Map<string, UserRef>();
  for (const group of chunk(cleanIds(ids), 500)) {
    const res = await userClient.resolveUsers({ ids: group });
    for (const r of res.users) map.set(r.id, r);
  }
  return map;
}
