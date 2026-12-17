import { keepPreviousData, useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import type { MessageInitShape } from "@bufbuild/protobuf";

import type { CreatePrescriptionRequestSchema, UpdatePrescriptionRequestSchema } from "@gen/prescription_iface/v1/prescription_pb";

import { customerClient, prescriptionClient, productClient } from "../../../core/lib/clients";
import { RX_QUICKS, type RxQuick, statusOfQuick } from "../../../core/lib/rx";

// The Resep screens' server state; keys start with "prescriptions". A write
// also refreshes the customer pages (their Resep tab) and the cashier.

export const PAGE_SIZE = 40;

export interface ListOpts {
  quick: RxQuick;
  query: string;
  page: number;
}

export const rxKeys = {
  all: ["prescriptions"] as const,
  list: (o: ListOpts) => ["prescriptions", "list", o] as const,
  counts: (query: string) => ["prescriptions", "counts", query] as const,
  one: (id: string) => ["prescriptions", "one", id] as const,
  products: (ids: readonly string[]) => ["prescriptions", "products", ids] as const,
};

const uniq = (ids: readonly string[]) => [...new Set(ids.filter(Boolean))].sort();

export function useRxList(o: ListOpts) {
  return useQuery({
    queryKey: rxKeys.list(o),
    queryFn: async () => {
      const res = await prescriptionClient.listPrescriptions({
        status: statusOfQuick(o.quick),
        query: o.query,
        limit: PAGE_SIZE,
        offset: o.page * PAGE_SIZE,
      });
      return { rows: res.prescriptions, total: res.total };
    },
    placeholderData: keepPreviousData,
  });
}

// useRxCounts: each chip's count under the search (one row asked per status,
// the total read; the server filters the status in SQL).
export function useRxCounts(query: string) {
  return useQuery({
    queryKey: rxKeys.counts(query),
    queryFn: async () => {
      const entries = await Promise.all(
        RX_QUICKS.filter((q) => q !== "all").map(async (q) => {
          const res = await prescriptionClient.listPrescriptions({ status: statusOfQuick(q), query, limit: 1 });
          return [q, res.total] as const;
        }),
      );
      return Object.fromEntries(entries) as Partial<Record<RxQuick, number>>;
    },
    placeholderData: keepPreviousData,
  });
}

export function useRx(id: string) {
  return useQuery({
    queryKey: rxKeys.one(id),
    queryFn: async () => {
      const res = await prescriptionClient.getPrescription({ id });
      if (!res.prescription) throw new Error("prescription not found");
      return res.prescription;
    },
    enabled: !!id,
  });
}

// useProductNames: name + SKU of the products on the shown prescriptions.
export function useProductNames(ids: readonly string[]) {
  const u = uniq(ids);
  return useQuery({
    queryKey: rxKeys.products(u),
    queryFn: async () => new Map((await productClient.resolveProducts({ ids: u })).products.map((p) => [p.id, p])),
    enabled: u.length > 0,
    staleTime: 60_000,
  });
}

// useProductUnits: the base unit of each product (the Rx quantity is in base
// units), read with GetProduct; a prescription has a handful of lines.
export function useProductUnits(ids: readonly string[]) {
  const u = uniq(ids);
  const results = useQueries({
    queries: u.map((id) => ({
      queryKey: ["prescriptions", "product", id],
      queryFn: async () => (await productClient.getProduct({ id })).product ?? null,
      staleTime: 60_000,
    })),
  });
  const map = new Map<string, { name: string; unit: string; sku: string }>();
  results.forEach((r) => {
    const p = r.data;
    if (p) map.set(p.id, { name: p.name, unit: p.units.find((x) => x.isBase)?.name || p.unit, sku: p.sku });
  });
  return { map, loading: results.some((r) => r.isPending) };
}

export function useCustomerPhone(id: string) {
  return useQuery({
    queryKey: ["prescriptions", "customer", id],
    queryFn: async () => (await customerClient.getCustomer({ id })).customer ?? null,
    enabled: !!id,
    staleTime: 60_000,
  });
}

function useInvalidate() {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: rxKeys.all }),
      qc.invalidateQueries({ queryKey: ["customers"] }),
      qc.invalidateQueries({ queryKey: ["pos"] }),
    ]);
}

type CreateInit = MessageInitShape<typeof CreatePrescriptionRequestSchema>;
type UpdateInit = MessageInitShape<typeof UpdatePrescriptionRequestSchema>;

export function useCreateRx() {
  const done = useInvalidate();
  return useMutation({
    mutationFn: async (req: CreateInit) => (await prescriptionClient.createPrescription(req)).prescription,
    onSuccess: done,
    meta: { silentError: true },
  });
}

export function useUpdateRx() {
  const done = useInvalidate();
  return useMutation({
    mutationFn: async (req: UpdateInit) => (await prescriptionClient.updatePrescription(req)).prescription,
    onSuccess: done,
    meta: { silentError: true },
  });
}

export function useVoidRx() {
  const done = useInvalidate();
  return useMutation({
    mutationFn: async (id: string) => (await prescriptionClient.voidPrescription({ id })).prescription,
    onSuccess: done,
    meta: { silentError: true },
  });
}

// searchCustomers: the patient picker's server search.
export async function searchCustomers(query: string) {
  return (await customerClient.searchCustomers({ query, limit: 8 })).customers;
}

// searchProducts: the medicine line search (name or SKU), active ones only.
export async function searchProducts(query: string) {
  return (await productClient.listProducts({ query, limit: 8 })).products.filter((p) => p.active);
}
