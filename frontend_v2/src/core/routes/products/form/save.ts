import { notify } from "@wargasipil/san-ui-kit";
import { useTranslation } from "react-i18next";

import type { Product } from "@gen/inventory_iface/v1/product_pb";

import { describeError, errorCode } from "../../../lib/errors";
import { serverFieldError, tokenOf } from "../../../lib/formErrors";
import { ImageRenditionError } from "../imageRenditions";
import { useCreateProduct, useDeleteImage, useSetManufacturers, useUpdateProduct, useUploadImage } from "../queries";
import { type FormErrors, formFieldOf } from "./checks";
import { createRequest, type PhotoState, type ProductForm, updateRequest } from "./form";

export type SaveOutcome = { ok: true; product: Product } | { ok: false; errors: FormErrors };

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x));

// useSaveProduct saves the page in up to three steps:
//  1. CreateProduct / UpdateProduct (name, SKU, units, prices, category, Rx,
//     expiry setting and the PRIMARY pabrik). A refusal the token catalog ties
//     to a field (product.sku_taken, category.archived, ...) comes back as that
//     field's answer; any other refusal rejects (FormPage's error toast).
//  2. SetProductManufacturers, when the approved list differs from what the
//     server now holds.
//  3. The picture: upload (two renditions) or delete.
// Steps 2 and 3 run on a product that IS saved, so their failure is told in a
// toast and the page still moves on (the product page can redo them).
export function useSaveProduct() {
  const { t } = useTranslation();
  const create = useCreateProduct();
  const update = useUpdateProduct();
  const setMakers = useSetManufacturers();
  const upload = useUploadImage();
  const deleteImage = useDeleteImage();

  const followUpFailed = (what: string, name: string, err: unknown) => {
    const description = err instanceof ImageRenditionError ? t(err.i18nKey) : describeError(err);
    notify.failed({ title: t(what, { name }), description, code: errorCode(err), error: err });
  };

  return async (f: ProductForm, photo: PhotoState, editing?: Product): Promise<SaveOutcome> => {
    let product: Product | undefined;
    try {
      const res = editing ? await update.mutateAsync(updateRequest(editing.id, f)) : await create.mutateAsync(createRequest(f));
      product = res.product;
    } catch (err) {
      const { field, message } = serverFieldError(err);
      const mine = formFieldOf(field) ?? (tokenOf(err).startsWith("manufacturer.") ? "makers" : undefined);
      if (mine) return { ok: false, errors: { [mine]: { text: message } } };
      throw err;
    }
    if (!product) throw new Error("product.not_found");

    if (!sameSet(f.makers, product.manufacturerIds) || product.manufacturerId !== f.primaryMaker) {
      try {
        const res = await setMakers.mutateAsync({
          productId: product.id,
          manufacturerIds: f.makers,
          primaryManufacturerId: f.primaryMaker,
        });
        product = res.product ?? product;
      } catch (err) {
        followUpFailed("v2.products.form.makersFailed", product.name, err);
      }
    }

    try {
      if (photo.file) await upload.mutateAsync({ productId: product.id, file: photo.file });
      else if (photo.removed && editing) await deleteImage.mutateAsync(product.id);
    } catch (err) {
      followUpFailed("v2.products.form.photoFailed", product.name, err);
    }
    return { ok: true, product };
  };
}
