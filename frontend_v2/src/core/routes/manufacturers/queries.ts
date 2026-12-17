import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { MessageInitShape } from "@bufbuild/protobuf";

import type {
  CreateManufacturerRequestSchema,
  UpdateManufacturerRequestSchema,
} from "@gen/inventory_iface/v1/manufacturer_pb";

import { manufacturerClient } from "../../lib/clients";

// The manufacturer (pabrik) screens' server state. Same RPCs and paging as the
// old frontend's queries/manufacturers.ts: the list is server-paginated and
// searched on the server; the count in the header is a server aggregate, so it
// does not change while the user pages.

export const PAGE_SIZE = 25;

export const manufacturerKeys = {
  all: ["manufacturers"] as const,
  list: (o: ListOpts) => ["manufacturers", "list", o] as const,
  summary: (includeInactive: boolean) => ["manufacturers", "summary", includeInactive] as const,
  one: (id: string) => ["manufacturers", "one", id] as const,
  products: (o: ProductsOpts) => ["manufacturers", "products", o] as const,
};

export interface ListOpts {
  includeInactive: boolean;
  query: string;
  page: number;
}

export function useManufacturersQuery(o: ListOpts) {
  return useQuery({
    queryKey: manufacturerKeys.list(o),
    queryFn: async () => {
      const res = await manufacturerClient.listManufacturers({
        includeInactive: o.includeInactive,
        query: o.query,
        limit: PAGE_SIZE,
        offset: o.page * PAGE_SIZE,
      });
      return { rows: res.manufacturers, total: res.total };
    },
    // A new page or search keeps the old rows on screen (the table shows its
    // own skeleton rows over them) instead of dropping back to the first-load
    // skeleton, so the search box keeps its focus.
    placeholderData: keepPreviousData,
  });
}

// Active manufacturers in total: the header's "· N aktif".
export function useActiveCountQuery() {
  return useQuery({
    queryKey: manufacturerKeys.summary(false),
    queryFn: async () => {
      const res = await manufacturerClient.getManufacturersSummary({ includeInactive: false, query: "" });
      return Number(res.totalManufacturers);
    },
  });
}

export function useManufacturerQuery(id: string) {
  return useQuery({
    queryKey: manufacturerKeys.one(id),
    queryFn: async () => {
      const res = await manufacturerClient.getManufacturer({ id });
      return res.manufacturer ?? null;
    },
    enabled: !!id,
  });
}

export interface ProductsOpts {
  manufacturerId: string;
  query: string;
  includeArchived: boolean;
  page: number;
  limit?: number;
}

// The catalog this manufacturer makes; ready stock is the active warehouse's
// (the server reads X-Warehouse-Id, like every stock read).
export function useManufacturerProductsQuery(o: ProductsOpts) {
  const limit = o.limit ?? PAGE_SIZE;
  return useQuery({
    queryKey: manufacturerKeys.products({ ...o, limit }),
    queryFn: async () => {
      const res = await manufacturerClient.listManufacturerProducts({
        manufacturerId: o.manufacturerId,
        query: o.query,
        includeArchived: o.includeArchived,
        limit,
        offset: o.page * limit,
      });
      return { rows: res.products, total: res.total };
    },
    enabled: !!o.manufacturerId,
    placeholderData: keepPreviousData,
  });
}

// productCounts is the Summary tile: how many products name this manufacturer,
// active and archived. Two one-row reads of the same paged RPC (its `total`),
// so no product list is loaded for a count.
export function useProductCounts(manufacturerId: string) {
  return useQuery({
    queryKey: [...manufacturerKeys.all, "productCounts", manufacturerId],
    queryFn: async () => {
      const count = (includeArchived: boolean) =>
        manufacturerClient.listManufacturerProducts({ manufacturerId, includeArchived, limit: 1, offset: 0 });
      const [active, all] = await Promise.all([count(false), count(true)]);
      return { active: active.total, all: all.total };
    },
    enabled: !!manufacturerId,
  });
}

function useInvalidate() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: manufacturerKeys.all });
}

// Create / update show their failure on the form field (code_taken,
// name_taken), so the global toast stays out of it.
export function useCreateManufacturer() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (req: MessageInitShape<typeof CreateManufacturerRequestSchema>) => {
      const res = await manufacturerClient.createManufacturer(req);
      return res.manufacturer!;
    },
    onSuccess: invalidate,
    meta: { silentError: true },
  });
}

export function useUpdateManufacturer() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (req: MessageInitShape<typeof UpdateManufacturerRequestSchema>) => {
      const res = await manufacturerClient.updateManufacturer(req);
      return res.manufacturer!;
    },
    onSuccess: invalidate,
    meta: { silentError: true },
  });
}

// Archive / restore run inside the kit's confirm (or a bulk loop) that
// reports its own failure, so they are silent here too.
export function useSetActive() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async ({ id, active }: { id: string; active: boolean }) => {
      if (active) await manufacturerClient.unarchiveManufacturer({ id });
      else await manufacturerClient.archiveManufacturer({ id });
    },
    onSettled: invalidate,
    meta: { silentError: true },
  });
}
