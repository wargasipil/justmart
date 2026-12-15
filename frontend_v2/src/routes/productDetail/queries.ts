import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { ProductImageVariant } from "@gen/inventory_iface/v1/product_pb";

import {
  batchClient,
  categoryClient,
  manufacturerClient,
  productClient,
  productDiscountClient,
  productPriceTierClient,
  stockClient,
  supplierClient,
  userClient,
} from "../../lib/clients";
import { dataUrlFromBytes } from "./imageRenditions";

// The product detail page's server state. Each tab owns its own paged query
// (keyed by product id, so another product starts on page 1), as the old
// frontend's Product*Tab files did. Names of referenced things (category,
// pabrik, pemasok, user) resolve by ids, never from a preloaded list.

export const PAGE_SIZE = 25;

// The product itself sits under the catalog's root key ["products"], so a save
// on the products screens (list, edit page) refreshes this page too. Every
// other read here is under ["productDetail"].
export const detailKeys = {
  product: (id: string) => ["products", "detail", id] as const,
  all: ["productDetail"] as const,
  list: (kind: string, productId: string, ...rest: unknown[]) => ["productDetail", kind, productId, ...rest] as const,
  refs: (kind: string, ids: readonly string[]) => ["productDetail", "refs", kind, ids] as const,
};

// Same key scheme as the products list, so a thumbnail fetched there is reused.
export const imageKey = (id: string, variant: ProductImageVariant, version: number) =>
  ["productImages", id, variant, version] as const;

export interface Paged<T> {
  rows: T[];
  total: number;
}

export function useProduct(id: string) {
  return useQuery({
    queryKey: detailKeys.product(id),
    queryFn: async () => {
      const res = await productClient.getProduct({ id });
      if (!res.product) throw new Error("product.not_found");
      return res.product;
    },
    enabled: !!id,
  });
}

// A product's picture as a data URL ("" = none). version = imageUpdatedAt;
// 0 means no picture and no request.
export function useProductImage(productId: string, version: number, variant = ProductImageVariant.THUMB) {
  return useQuery({
    queryKey: imageKey(productId, variant, version),
    queryFn: async () => {
      const res = await productClient.getProductImage({ productId, variant });
      return dataUrlFromBytes(res.imageData, res.contentType);
    },
    enabled: !!productId && version > 0,
    staleTime: Infinity,
    gcTime: 30 * 60_000,
  });
}

function useRefs<T extends { id: string }>(kind: string, ids: readonly string[], load: (ids: string[]) => Promise<T[]>) {
  const uniq = [...new Set(ids.filter(Boolean))].sort();
  const q = useQuery({
    queryKey: detailKeys.refs(kind, uniq),
    queryFn: async () => new Map((await load(uniq)).map((r) => [r.id, r])),
    enabled: uniq.length > 0,
    staleTime: 5 * 60_000,
  });
  return q.data ?? new Map<string, T>();
}

export const useCategoryRefs = (ids: readonly string[]) =>
  useRefs("categories", ids, async (ids) => (await categoryClient.resolveCategories({ ids })).categories);
export const useManufacturerRefs = (ids: readonly string[]) =>
  useRefs("manufacturers", ids, async (ids) => (await manufacturerClient.resolveManufacturers({ ids })).manufacturers);
export const useSupplierRefs = (ids: readonly string[]) =>
  useRefs("suppliers", ids, async (ids) => (await supplierClient.resolveSuppliers({ ids })).suppliers);
export const useUserRefs = (ids: readonly string[]) =>
  useRefs("users", ids, async (ids) => (await userClient.resolveUsers({ ids })).users);

// paged builds a page query: page is 1-based (the kit's pager).
function usePaged<T>(key: readonly unknown[], load: (limit: number, offset: number) => Promise<Paged<T>>, page: number, enabled = true) {
  return useQuery({
    queryKey: [...key, page],
    queryFn: () => load(PAGE_SIZE, (page - 1) * PAGE_SIZE),
    placeholderData: keepPreviousData,
    enabled,
  });
}

// The stock's expiry at a glance, from three one-row reads of the in-stock
// lots: the lot that expires first (the server's default order is soonest
// expiry first) with the lot count, and how many lots expire within 30 and
// within 90 days (expired ones included). Feeds the summary tile, the warning
// bar and the Batches tab count.
export function useExpiryOverview(productId: string) {
  return useQuery({
    queryKey: detailKeys.list("expiryOverview", productId),
    queryFn: async () => {
      const now = Math.floor(Date.now() / 1000);
      const within = (days: number) =>
        batchClient.listBatches({
          productId,
          onlyInStock: true,
          dateField: "expiry",
          toUnix: BigInt(now + days * 86_400),
          limit: 1,
          offset: 0,
        });
      const [all, urgent, soon] = await Promise.all([
        batchClient.listBatches({ productId, onlyInStock: true, limit: 1, offset: 0 }),
        within(30),
        within(90),
      ]);
      return { nearest: all.batches[0], lots: all.total, urgent: urgent.total, soon: soon.total - urgent.total };
    },
    enabled: !!productId,
  });
}

export type BatchSort = { key: string; desc: boolean } | null;

export const useBatches = (productId: string, page: number, sort: BatchSort) =>
  usePaged(
    detailKeys.list("batches", productId, sort?.key ?? "", sort?.desc ?? false),
    async (limit, offset) => {
      const res = await batchClient.listBatches({
        productId,
        onlyInStock: true,
        sortBy: sort?.key ?? "",
        sortDesc: sort?.desc ?? false,
        limit,
        offset,
      });
      return { rows: res.batches, total: res.total };
    },
    page,
  );

export const useMovements = (productId: string, page: number) =>
  usePaged(detailKeys.list("movements", productId), async (limit, offset) => {
    const res = await stockClient.listMovements({ productId, limit, offset });
    return { rows: res.movements, total: res.total };
  }, page);

export const useUnitPrices = (productId: string, page: number) =>
  usePaged(detailKeys.list("unitPrices", productId), async (limit, offset) => {
    const res = await productClient.listProductUnitPrices({ productId, limit, offset });
    return { rows: res.prices, total: res.total };
  }, page);

export const useTierPrices = (productId: string, page: number) =>
  usePaged(detailKeys.list("tierPrices", productId), async (limit, offset) => {
    const res = await productPriceTierClient.listProductTierPrices({ productId, limit, offset });
    return { rows: res.prices, total: res.total };
  }, page);

export const useRestockLogs = (productId: string, page: number) =>
  usePaged(detailKeys.list("restocks", productId), async (limit, offset) => {
    const res = await productClient.listProductRestockLogs({ productId, limit, offset });
    return { rows: res.logs, total: res.total };
  }, page);

export const useDiscounts = (productId: string, page: number) =>
  usePaged(detailKeys.list("discounts", productId), async (limit, offset) => {
    const res = await productDiscountClient.listProductDiscounts({ productId, limit, offset });
    return { rows: res.discounts, total: res.total };
  }, page);

export const useTiers = (productId: string, page: number) =>
  usePaged(detailKeys.list("tiers", productId), async (limit, offset) => {
    const res = await productPriceTierClient.listProductPriceTiers({ productId, limit, offset });
    return { rows: res.tiers, total: res.total };
  }, page);

// A lot's last five expiry corrections (context in the expiry dialog).
export function useExpiryChanges(batchId: string) {
  return useQuery({
    queryKey: detailKeys.list("expiryChanges", batchId),
    queryFn: async () => {
      const res = await batchClient.listBatchExpiryChanges({ batchId, limit: 5, offset: 0 });
      return { rows: res.changes, total: res.total };
    },
    enabled: !!batchId,
  });
}

// Pabrik search for the approved-makers picker (manager-only RPC).
export function useManufacturerSearch(query: string, enabled: boolean) {
  return useQuery({
    queryKey: ["productDetail", "manufacturerSearch", query],
    queryFn: async () => (await manufacturerClient.searchManufacturers({ query, limit: 20 })).manufacturers,
    enabled,
    placeholderData: keepPreviousData,
  });
}
