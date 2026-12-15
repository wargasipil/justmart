import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { MessageInitShape } from "@bufbuild/protobuf";

import type { CreateCategoryRequestSchema, UpdateCategoryRequestSchema } from "@gen/inventory_iface/v1/category_pb";
import { ProductImageVariant } from "@gen/inventory_iface/v1/product_pb";

import { categoryClient, productClient } from "../../lib/clients";

// The category screens' server state. Categories are a small bounded set, so
// the whole set (archived ones included) is one listCategories call; the tree,
// the detail page, the parent picker and the archived view all read it. A
// category's products are server-paginated (listProducts by category_id; a
// group includes its sub-categories').

export const PAGE_SIZE = 25;
const ALL = 1000;

export const categoryKeys = {
  all: ["categories"] as const,
  list: ["categories", "all"] as const,
  products: (o: ProductsOpts) => ["categories", "products", o] as const,
};

export function useAllCategories() {
  return useQuery({
    queryKey: categoryKeys.list,
    queryFn: async () => {
      const res = await categoryClient.listCategories({ includeInactive: true, limit: ALL, offset: 0 });
      return res.categories;
    },
  });
}

export interface ProductsOpts {
  categoryId: string;
  query: string;
  page: number;
}

export function useCategoryProducts(o: ProductsOpts) {
  return useQuery({
    queryKey: categoryKeys.products(o),
    queryFn: async () => {
      const res = await productClient.listProducts({
        categoryId: o.categoryId,
        query: o.query,
        limit: PAGE_SIZE,
        offset: o.page * PAGE_SIZE,
      });
      return { rows: res.products, total: res.total };
    },
    enabled: !!o.categoryId,
    placeholderData: keepPreviousData,
  });
}

function dataUrl(bytes: Uint8Array, type: string): string {
  if (bytes.length === 0) return "";
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${type};base64,${btoa(binary)}`;
}

// The THUMB picture of a product, keyed on its imageUpdatedAt; 0 = no picture
// and no request (same rule as the old frontend's ProductImage).
export function useProductThumb(productId: string, version: bigint) {
  return useQuery({
    queryKey: ["productImage", productId, ProductImageVariant.THUMB, version.toString()],
    queryFn: async () => {
      const res = await productClient.getProductImage({ productId, variant: ProductImageVariant.THUMB });
      return dataUrl(res.imageData, res.contentType);
    },
    enabled: !!productId && version > 0n,
    staleTime: Infinity,
    gcTime: 30 * 60_000,
    // A missing picture just shows the placeholder.
    meta: { silentError: true },
  });
}

function useInvalidate() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: categoryKeys.all });
}

// Create / update show their refusals on the form's fields.
export function useCreateCategory() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (req: MessageInitShape<typeof CreateCategoryRequestSchema>) => (await categoryClient.createCategory(req)).category!,
    onSuccess: invalidate,
    meta: { silentError: true },
  });
}

export function useUpdateCategory() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (req: MessageInitShape<typeof UpdateCategoryRequestSchema>) => (await categoryClient.updateCategory(req)).category!,
    onSuccess: invalidate,
    meta: { silentError: true },
  });
}

// Archive runs inside the kit's confirm, which reports its own failure;
// restore reports its own too.
export function useSetActive() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async ({ id, active }: { id: string; active: boolean }) => {
      if (active) await categoryClient.unarchiveCategory({ id });
      else await categoryClient.archiveCategory({ id });
    },
    onSettled: invalidate,
    meta: { silentError: true },
  });
}
