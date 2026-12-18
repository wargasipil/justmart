import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { MessageInitShape } from "@bufbuild/protobuf";

import {
  ProductImageVariant,
  ProductKind,
  CreateProductRequestSchema,
  ImportProductsRequestSchema,
  SetProductManufacturersRequestSchema,
  UpdateProductRequestSchema,
} from "@gen/inventory_iface/v1/product_pb";

import { categoryClient, manufacturerClient, productClient, settingsClient, supplierClient, unitClient } from "../../lib/clients";
import { fetchAll } from "../../lib/fetchAll";
import { dataUrlFromBytes, makeImageRenditions } from "./imageRenditions";

// The Products screens' server state: the catalog list (server-paginated and
// server-searched, like the old frontend's queries/products.ts), its summary
// tiles, one product for the edit page, the category tree and manufacturer
// lookups for the pickers, and the catalog writes.

export const PAGE_SIZE = 40;

export interface ProductListFilter {
  query: string;
  // a group's or a sub-category's id; "" = every category. A group matches
  // its sub-categories too (server side).
  categoryId: string;
  // YYYY-MM-DD or "": only products not counted (opname) since that day.
  opnameBefore: string;
  archived: boolean;
  // Which kind of product the page lists (core: every kind; a pack page may
  // list one, e.g. the restaurant's Menu = ITEM, Bahan baku = INGREDIENT).
  // Set by the page, never by the URL.
  kind: ProductKind;
}

export const noFilter: ProductListFilter = {
  query: "",
  categoryId: "",
  opnameBefore: "",
  archived: false,
  kind: ProductKind.UNSPECIFIED,
};

export const productKeys = {
  all: ["products"] as const,
  list: (f: ProductListFilter, page: number) => ["products", "list", f, page] as const,
  summary: (f: ProductListFilter) => ["products", "summary", f] as const,
  one: (id: string) => ["products", "form", id] as const,
};

// Every key below carries a "products-*" part so it cannot clash with a
// sibling screen's key under the same root holding a differently shaped
// value; the shared root still lets their invalidations reach these.
// Images have their own root (as in the old frontend): product writes
// invalidate productKeys.all and must not refetch every thumbnail.
const imageKeys = {
  thumb: (id: string, version: number) => ["productImages", "products-thumb", id, version] as const,
};

function listRequest(f: ProductListFilter) {
  return {
    query: f.query,
    categoryId: f.categoryId,
    opnameBefore: f.opnameBefore,
    onlyArchived: f.archived,
    kind: f.kind,
  };
}

// page is 1-based (the kit's pager).
export function useProductList(f: ProductListFilter, page: number) {
  return useQuery({
    queryKey: productKeys.list(f, page),
    queryFn: async () => {
      const res = await productClient.listProducts({
        ...listRequest(f),
        limit: PAGE_SIZE,
        offset: (page - 1) * PAGE_SIZE,
      });
      return { rows: res.products, total: res.total };
    },
    placeholderData: keepPreviousData,
  });
}

// fetchProductsForExport: every product matching the list's search and
// filters (all pages), for Ekspor CSV.
export function fetchProductsForExport(f: ProductListFilter) {
  return fetchAll(async (limit, offset) => {
    const res = await productClient.listProducts({ ...listRequest(f), limit, offset });
    return { rows: res.products, total: res.total };
  });
}

// The unit catalog (Settings > Satuan, every role may read it): the packs
// "Satuan stok" offers per base unit.
export function useUnitCatalog() {
  return useQuery({
    queryKey: ["units", "products-catalog"],
    queryFn: async () => (await unitClient.listUnitBases({ includeInactive: false, limit: 1000 })).bases,
    staleTime: 60_000,
  });
}

// supplierNames resolves supplier ids to names (the last-supplier column and
// the export); ids are deduped and sorted so the key is stable.
export async function supplierNames(ids: readonly string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean))].sort();
  const out = new Map<string, string>();
  for (let i = 0; i < unique.length; i += 500) {
    const res = await supplierClient.resolveSuppliers({ ids: unique.slice(i, i + 500) });
    for (const s of res.suppliers) out.set(s.id, s.name);
  }
  return out;
}

export function useSupplierNames(ids: readonly string[], enabled: boolean) {
  const unique = [...new Set(ids.filter(Boolean))].sort();
  return useQuery({
    queryKey: ["suppliers", "products-names", unique],
    queryFn: () => supplierNames(unique),
    enabled: enabled && unique.length > 0,
    staleTime: 60_000,
  });
}

// Ready + on-order stock over EVERY matching product (not the page).
export function useProductSummary(f: ProductListFilter) {
  return useQuery({
    queryKey: productKeys.summary(f),
    queryFn: () => productClient.getProductsSummary(listRequest(f)),
    placeholderData: keepPreviousData,
  });
}

export function useProduct(id: string) {
  return useQuery({
    queryKey: productKeys.one(id),
    queryFn: async () => {
      const res = await productClient.getProduct({ id });
      if (!res.product) throw new Error("product.not_found");
      return res.product;
    },
    enabled: !!id,
  });
}

// The category tree is a small bounded set: one read serves the filter and
// the form's picker. Archived ones come too, so an edit page can still name a
// product's archived category; pickers offer only active ones.
export function useCategories() {
  return useQuery({
    queryKey: ["categories", "products-picker"],
    queryFn: async () => (await categoryClient.listCategories({ limit: 1000, includeInactive: true })).categories,
    staleTime: 60_000,
  });
}

// The low-stock threshold (Settings). GetSettings is OWNER + PHARMACIST only,
// so the till gets no "Low" badge (only "Out").
export function useLowStockThreshold(enabled: boolean) {
  const q = useQuery({
    queryKey: ["settings", "products-threshold"],
    queryFn: () => settingsClient.getSettings({}),
    enabled,
    staleTime: 5 * 60_000,
    meta: { silentError: true },
  });
  return q.data?.settings?.lowStockThreshold;
}

// A product's THUMB as a data URL; version 0 (no picture) never requests.
export function useProductThumb(productId: string, version: number) {
  return useQuery({
    queryKey: imageKeys.thumb(productId, version),
    queryFn: async () => {
      const res = await productClient.getProductImage({ productId, variant: ProductImageVariant.THUMB });
      return dataUrlFromBytes(res.imageData, res.contentType);
    },
    enabled: !!productId && version > 0,
    staleTime: Infinity,
    gcTime: 30 * 60_000,
    meta: { silentError: true },
  });
}

// Manufacturer names by id (resolve-by-ids, never a full preload).
export function useManufacturerRefs(ids: readonly string[]) {
  const uniq = [...new Set(ids.filter(Boolean))].sort();
  const q = useQuery({
    queryKey: ["manufacturers", "products-refs", uniq],
    queryFn: async () => (await manufacturerClient.resolveManufacturers({ ids: uniq })).manufacturers,
    enabled: uniq.length > 0,
    staleTime: 60_000,
  });
  return new Map((q.data ?? []).map((m) => [m.id, m]));
}

export function useManufacturerSearch(query: string) {
  return useQuery({
    queryKey: ["manufacturers", "products-search", query],
    queryFn: async () => (await manufacturerClient.searchManufacturers({ query, limit: 8 })).manufacturers,
    enabled: query.trim().length > 0,
    placeholderData: keepPreviousData,
  });
}

function useInvalidate() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: productKeys.all });
}

// The form shows the server's field errors itself (serverFieldError), so the
// saves are silent for the global toast.
export function useCreateProduct() {
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof CreateProductRequestSchema>) => productClient.createProduct(req),
    onSuccess: useInvalidate(),
    meta: { silentError: true },
  });
}

export function useUpdateProduct() {
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof UpdateProductRequestSchema>) => productClient.updateProduct(req),
    onSuccess: useInvalidate(),
    meta: { silentError: true },
  });
}

export function useSetManufacturers() {
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof SetProductManufacturersRequestSchema>) => productClient.setProductManufacturers(req),
    onSuccess: useInvalidate(),
    meta: { silentError: true },
  });
}

// Takes the raw File and makes both renditions itself (two-rendition rule).
export function useUploadImage() {
  return useMutation({
    mutationFn: async ({ productId, file }: { productId: string; file: File }) => {
      const { original, thumb, contentType } = await makeImageRenditions(file);
      return productClient.uploadProductImage({ productId, imageData: original, thumbData: thumb, contentType });
    },
    onSuccess: useInvalidate(),
    meta: { silentError: true },
  });
}

export function useDeleteImage() {
  return useMutation({
    mutationFn: (productId: string) => productClient.deleteProductImage({ productId }),
    onSuccess: useInvalidate(),
    meta: { silentError: true },
  });
}

export function useArchiveProduct() {
  return useMutation({
    mutationFn: (id: string) => productClient.archiveProduct({ id }),
    onSuccess: useInvalidate(),
  });
}

export function useUnarchiveProduct() {
  return useMutation({
    mutationFn: (id: string) => productClient.unarchiveProduct({ id }),
    onSuccess: useInvalidate(),
  });
}

export function useImportProducts() {
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof ImportProductsRequestSchema>) => productClient.importProducts(req),
    onSuccess: useInvalidate(),
  });
}
