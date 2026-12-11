import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { MessageInitShape } from "@bufbuild/protobuf";

import { customerClient } from "../lib/clients";
import type { SearchCustomersRequest } from "../gen/customer_iface/v1/customer_pb";
import {
  ArchiveCustomerRequestSchema,
  CreateCustomerRequestSchema,
  UpdateCustomerRequestSchema,
} from "../gen/customer_iface/v1/customer_pb";

import { ALL_LIMIT, DEFAULT_PAGE_SIZE, keepPageData } from "../lib/pagination";

export type CustomersQueryOpts = {
  includeInactive?: boolean;
  query?: string;
  page?: number;
  pageSize?: number;
};

export const customerKeys = {
  all: ["customers"] as const,
  list: (opts: Required<CustomersQueryOpts>) =>
    [...customerKeys.all, "list", opts] as const,
  search: (query: string) => [...customerKeys.all, "search", query] as const,
};

// Server-paginated. Returns { rows, total }. For page-level name maps pass
// { pageSize: ALL_LIMIT } or use useAllCustomersQuery.
export function useCustomersQuery(opts: CustomersQueryOpts = {}) {
  const {
    includeInactive = false,
    query = "",
    page = 0,
    pageSize = DEFAULT_PAGE_SIZE,
  } = opts;
  const q = useQuery({
    queryKey: customerKeys.list({ includeInactive, query, page, pageSize }),
    placeholderData: keepPageData(customerKeys.list({ includeInactive, query, page, pageSize })),
    queryFn: async () => {
      const res = await customerClient.listCustomers({
        includeInactive,
        query,
        limit: pageSize,
        offset: page * pageSize,
      });
      return { rows: res.customers, total: res.total };
    },
  });
  return { ...q, rows: q.data?.rows ?? [], total: q.data?.total ?? 0 };
}

export function useAllCustomersQuery(includeInactive = false) {
  return useCustomersQuery({ includeInactive, pageSize: ALL_LIMIT });
}

export function useCustomerSearchQuery(query: string, enabled = true) {
  return useQuery({
    queryKey: customerKeys.search(query),
    queryFn: async () => {
      const res = await customerClient.searchCustomers({ query, limit: 20 });
      return res.customers;
    },
    enabled,
    staleTime: 10_000,
  });
}

// Imperative search — call directly from <SearchableSelect loadOptions={...}>.
// Mirrors the searchSuppliers / searchProducts / searchBatches contract.
export async function searchCustomers(query: string) {
  const res = await customerClient.searchCustomers({ query, limit: 20 });
  return res.customers;
}

// Single customer detail — backs the resep patient-info panel (phone/address).
export function useCustomerQuery(id: string) {
  return useQuery({
    queryKey: [...customerKeys.all, "detail", id],
    queryFn: async () => {
      const res = await customerClient.getCustomer({ id });
      return res.customer;
    },
    enabled: !!id,
    staleTime: 30_000,
  });
}

export function useCreateCustomerMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof CreateCustomerRequestSchema>) =>
      customerClient.createCustomer(req),
    onSuccess: () => qc.invalidateQueries({ queryKey: customerKeys.all }),
  });
}

export function useUpdateCustomerMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof UpdateCustomerRequestSchema>) =>
      customerClient.updateCustomer(req),
    onSuccess: () => qc.invalidateQueries({ queryKey: customerKeys.all }),
  });
}

export function useArchiveCustomerMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof ArchiveCustomerRequestSchema>) =>
      customerClient.archiveCustomer(req),
    onSuccess: () => qc.invalidateQueries({ queryKey: customerKeys.all }),
  });
}

// Keep SearchCustomersRequest re-exported for callers that need the type.
export type { SearchCustomersRequest };
