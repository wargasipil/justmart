import type { MessageInitShape } from "@bufbuild/protobuf";
import { keepPreviousData, useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { isoDate, todayOf } from "@wargasipil/san-ui-kit";

import type { CreatePriceAgreementsRequestSchema, UpdatePriceAgreementRequestSchema } from "@gen/inventory_iface/v1/price_agreement_pb";

import { priceAgreementClient, productClient, supplierClient } from "../../lib/clients";
import { type AgrChip, chipRequest, chipsOf, inChip, pageOf } from "./model";

// The Kesepakatan harga screens' server state. Every key starts with
// "priceAgreements"; a write also refreshes "suppliers" (the supplier page's
// Kesepakatan tab reads the same agreements).

export const PAGE_SIZE = 40;
// The "Segera habis" and "Diarsipkan" chips have no server filter: they read
// the nearest server list up to this many rows and narrow it here.
const CLIENT_CAP = 1000;

export const todayIso = () => isoDate(todayOf());

export interface ListOpts {
  chip: AgrChip;
  query: string;
  supplierId: string;
  page: number;
}

type Filter = Pick<ListOpts, "query" | "supplierId">;

export const agrKeys = {
  all: ["priceAgreements"] as const,
  page: (o: ListOpts) => ["priceAgreements", "page", o] as const,
  capped: (chip: AgrChip, f: Filter) => ["priceAgreements", "capped", chipRequest(chip).validity, chipRequest(chip).includeInactive, f] as const,
  count: (chip: AgrChip, f: Filter) => ["priceAgreements", "count", chip, f] as const,
  existingAll: ["priceAgreements", "existing"] as const,
  existing: (supplierId: string, productId: string) => ["priceAgreements", "existing", supplierId, productId] as const,
  products: (ids: readonly string[]) => ["priceAgreements", "productRefs", ids] as const,
  suppliers: (ids: readonly string[]) => ["priceAgreements", "supplierRefs", ids] as const,
  supplierSearch: (q: string) => ["priceAgreements", "supplierSearch", q] as const,
  productSearch: (q: string) => ["priceAgreements", "productSearch", q] as const,
  restock: (supplierId: string, sku: string) => ["priceAgreements", "restock", supplierId, sku] as const,
};

const cappedFn = (chip: AgrChip, f: Filter) => async () => {
  const r = chipRequest(chip);
  const res = await priceAgreementClient.listPriceAgreements({ ...f, validity: r.validity, includeInactive: r.includeInactive, limit: CLIENT_CAP });
  return res.agreements;
};

// useAgreementPage is one page of the chosen chip: from the server (limit /
// offset / total) for the date chips, or cut from the capped list for the
// client chips.
export function useAgreementPage(o: ListOpts) {
  const f: Filter = { query: o.query, supplierId: o.supplierId };
  const client = chipRequest(o.chip).client;
  const capped = useQuery({ queryKey: agrKeys.capped(o.chip, f), queryFn: cappedFn(o.chip, f), enabled: client, placeholderData: keepPreviousData });
  const server = useQuery({
    queryKey: agrKeys.page(o),
    queryFn: async () => {
      const r = chipRequest(o.chip);
      const res = await priceAgreementClient.listPriceAgreements({
        ...f,
        validity: r.validity,
        includeInactive: r.includeInactive,
        limit: PAGE_SIZE,
        offset: o.page * PAGE_SIZE,
      });
      return { rows: res.agreements, total: res.total };
    },
    enabled: !client,
    placeholderData: keepPreviousData,
  });
  if (!client) return server;
  const today = todayIso();
  const all = (capped.data ?? []).filter((a) => inChip(a, o.chip, today));
  return { ...capped, data: capped.data ? { rows: pageOf(all, o.page, PAGE_SIZE), total: all.length } : undefined } as typeof server;
}

// useChipCounts: each chip's number over the whole filter (not the page).
export function useChipCounts(f: Filter, archived: boolean): Partial<Record<AgrChip, number>> {
  const chips = chipsOf(archived);
  const today = todayIso();
  const results = useQueries({
    queries: chips.map((chip) =>
      chipRequest(chip).client
        ? { queryKey: agrKeys.capped(chip, f), queryFn: cappedFn(chip, f), select: (rows: Awaited<ReturnType<ReturnType<typeof cappedFn>>>) => rows.filter((a) => inChip(a, chip, today)).length }
        : {
            queryKey: agrKeys.count(chip, f),
            queryFn: async () => {
              const r = chipRequest(chip);
              const res = await priceAgreementClient.listPriceAgreements({ ...f, validity: r.validity, includeInactive: r.includeInactive, limit: 1 });
              return res.total;
            },
          },
    ),
  });
  return Object.fromEntries(chips.map((c, i) => [c, results[i]?.data as number | undefined]));
}

const uniq = (ids: readonly string[]) => [...new Set(ids.filter(Boolean))].sort();

// Names for a page of rows, resolved by id (never a full preload).
export function useProductRefs(ids: readonly string[]) {
  const u = uniq(ids);
  return useQuery({
    queryKey: agrKeys.products(u),
    queryFn: async () => new Map((await productClient.resolveProducts({ ids: u })).products.map((p) => [p.id, p])),
    enabled: u.length > 0,
    staleTime: 5 * 60_000,
    placeholderData: keepPreviousData,
  });
}

export function useSupplierRefs(ids: readonly string[]) {
  const u = uniq(ids);
  return useQuery({
    queryKey: agrKeys.suppliers(u),
    queryFn: async () => new Map((await supplierClient.resolveSuppliers({ ids: u })).suppliers.map((s) => [s.id, s])),
    enabled: u.length > 0,
    staleTime: 5 * 60_000,
    placeholderData: keepPreviousData,
  });
}

export function useSupplierSearch(query: string) {
  return useQuery({
    queryKey: agrKeys.supplierSearch(query),
    queryFn: async () => (await supplierClient.listSuppliers({ query, limit: 8 })).suppliers,
    enabled: query !== "",
  });
}

export function useProductSearch(query: string) {
  return useQuery({
    queryKey: agrKeys.productSearch(query),
    queryFn: async () => (await productClient.listProducts({ query, limit: 8 })).products,
    enabled: query !== "",
  });
}

// useExisting: the supplier's active agreements for each product of the
// form (one small request per product), so a line that would be refused
// (one active agreement per supplier, product and unit) shows it at once.
export function useExisting(supplierId: string, productIds: readonly string[]) {
  const u = uniq(productIds);
  const results = useQueries({
    queries: u.map((productId) => ({
      queryKey: agrKeys.existing(supplierId, productId),
      queryFn: async () => (await priceAgreementClient.listPriceAgreements({ supplierId, productId, limit: 100 })).agreements,
      enabled: !!supplierId,
    })),
  });
  return results.flatMap((r) => r.data ?? []);
}

// useLastBuys: what the shop last paid this supplier per base unit for each
// line's product (ListSupplierRestocks searched by the SKU), by product id.
export function useLastBuys(supplierId: string, lines: readonly { productId: string; sku: string }[]) {
  const results = useQueries({
    queries: lines.map((l) => ({
      queryKey: agrKeys.restock(supplierId, l.sku),
      queryFn: async () => (await supplierClient.listSupplierRestocks({ supplierId, query: l.sku, limit: 10 })).restocks,
      enabled: !!supplierId && !!l.sku,
      staleTime: 60_000,
    })),
  });
  const out = new Map<string, bigint>();
  results.forEach((r, i) => {
    const id = lines[i]?.productId;
    const hit = r.data?.find((x) => x.productId === id);
    if (id && hit) out.set(id, hit.lastPrice);
  });
  return out;
}

function useInvalidate() {
  const qc = useQueryClient();
  return () => Promise.all([qc.invalidateQueries({ queryKey: agrKeys.all }), qc.invalidateQueries({ queryKey: ["suppliers"] })]);
}

// Create / update show a refusal on the form or dialog: no global toast.
export function useCreateAgreements() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (req: MessageInitShape<typeof CreatePriceAgreementsRequestSchema>) => (await priceAgreementClient.createPriceAgreements(req)).agreements,
    onSuccess: () => invalidate(),
    meta: { silentError: true },
  });
}

export function useUpdateAgreement() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (req: MessageInitShape<typeof UpdatePriceAgreementRequestSchema>) => (await priceAgreementClient.updatePriceAgreement(req)).agreement!,
    onSuccess: () => invalidate(),
    meta: { silentError: true },
  });
}

// Archive runs inside the kit confirm, which toasts a failure itself.
export function useArchiveAgreement() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => priceAgreementClient.archivePriceAgreement({ id }),
    onSuccess: () => invalidate(),
    meta: { silentError: true },
  });
}

// Restore has no dialog: a refusal (price_agreement.exists) is the global toast.
export function useUnarchiveAgreement() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => priceAgreementClient.unarchivePriceAgreement({ id }),
    onSuccess: () => invalidate(),
  });
}
