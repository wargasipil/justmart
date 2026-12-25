import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { MessageInitShape } from "@bufbuild/protobuf";

import type { SetBatchExpiryRequestSchema } from "@gen/inventory_iface/v1/batch_pb";
import type { LabelMode, SetProductManufacturersRequestSchema } from "@gen/inventory_iface/v1/product_pb";

import { batchClient, productClient, productDiscountClient, productPriceTierClient } from "../../lib/clients";
import { makeImageRenditions } from "./imageRenditions";

// The product page's writes. Every one is OWNER + PHARMACIST on the server
// (except PrintProductLabel, open to every role); the page shows their
// controls only for canManageProducts. A write refreshes the product (under
// the catalog's ["products"] key, so the list sees it too) and this page's
// lists.

function refresh(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: ["products"] });
  void qc.invalidateQueries({ queryKey: ["productDetail"] });
  // The Batch list (Inventori) shows lots too: its "Ubah kedaluwarsa" uses
  // the same dialog.
  void qc.invalidateQueries({ queryKey: ["stock"] });
}

function useWrite<V, R>(fn: (v: V) => Promise<R>, silentError = false) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => refresh(qc), meta: { silentError } });
}

export const useArchive = () => useWrite((id: string) => productClient.archiveProduct({ id }));
export const useUnarchive = () => useWrite((id: string) => productClient.unarchiveProduct({ id }));

// Full-set replace of the approved pabrik list + the usual one. A refusal
// (manufacturer.primary_not_listed, ...) has no field: the global toast.
export const useSetManufacturers = () =>
  useWrite((req: MessageInitShape<typeof SetProductManufacturersRequestSchema>) => productClient.setProductManufacturers(req));

// Field errors (batch.reason_required, batch.expiry_unchanged) go onto the
// dialog's fields, so no global toast.
export const useSetBatchExpiry = () =>
  useWrite((req: MessageInitShape<typeof SetBatchExpiryRequestSchema>) => batchClient.setBatchExpiry(req), true);

// id "" = create for productId; else update that row.
export interface TierInput {
  id: string;
  productId: string;
  productUnitId: string;
  minQty: number;
  price: bigint;
}

export interface DiscountInput {
  id: string;
  productId: string;
  discountType: "FIXED" | "PERCENT";
  perItem: boolean;
  // FIXED: whole rupiah; PERCENT: basis points.
  value: bigint;
  minQty: number;
  // "" = the base unit.
  minQtyUnitId: string;
  // YYYY-MM-DD or "" (no end).
  expiresAt: string;
}

export const useSaveTier = () =>
  useWrite<TierInput, unknown>(
    ({ id, productId, ...v }: TierInput) =>
      id
        ? productPriceTierClient.updateProductPriceTier({ id, ...v })
        : productPriceTierClient.createProductPriceTier({ productId, ...v }),
    true,
  );
export const useDeleteTier = () => useWrite((id: string) => productPriceTierClient.deleteProductPriceTier({ id }));

export const useSaveDiscount = () =>
  useWrite<DiscountInput, unknown>(
    ({ id, productId, ...v }: DiscountInput) =>
      id
        ? productDiscountClient.updateProductDiscount({ id, ...v })
        : productDiscountClient.createProductDiscount({ productId, ...v }),
    true,
  );
export const useDeleteDiscount = () => useWrite((id: string) => productDiscountClient.deleteProductDiscount({ id }));

// The picture: the two renditions are made here (old queries/products.ts), so
// no caller can upload a raw file. Failures toast from the panel.
export const useUploadImage = () =>
  useWrite(async ({ productId, file }: { productId: string; file: File }) => {
    const { original, thumb, contentType } = await makeImageRenditions(file);
    return productClient.uploadProductImage({ productId, imageData: original, thumbData: thumb, contentType });
  }, true);
export const useDeleteImage = () => useWrite((productId: string) => productClient.deleteProductImage({ productId }));

// Barcode label on the shop's thermal printer: the printer the till uses (the
// old frontend's saved POS printer choice, empty = the server decides).
const POS_PRINTER_KEY = "justmart_pos_printer";
function savedPrinterTarget(): { deviceId: string; printerName: string } {
  const v = localStorage.getItem(POS_PRINTER_KEY) ?? "";
  if (!v) return { deviceId: "", printerName: "" };
  const i = v.indexOf("|");
  return i < 0 ? { deviceId: v, printerName: "" } : { deviceId: v.slice(0, i), printerName: v.slice(i + 1) };
}

export function usePrintLabel() {
  return useMutation({
    mutationFn: (req: { productId: string; productUnitId: string; copies: number; mode: LabelMode }) => {
      const target = savedPrinterTarget();
      return productClient.printProductLabel({
        ...req,
        connectorDeviceId: target.deviceId,
        printerName: target.printerName,
      });
    },
    // The dialog says it with its own title ("Label tidak dapat dicetak").
    meta: { silentError: true },
  });
}

// usePrintLabels prints many products' labels as ONE thermal job (the
// products list's Cetak label (n)); open to every role, like the single label.
export function usePrintLabels() {
  return useMutation({
    mutationFn: (req: { items: { productId: string; productUnitId: string; copies: number }[]; mode: LabelMode }) => {
      const target = savedPrinterTarget();
      return productClient.printProductLabels({
        ...req,
        connectorDeviceId: target.deviceId,
        printerName: target.printerName,
      });
    },
    meta: { silentError: true },
  });
}
