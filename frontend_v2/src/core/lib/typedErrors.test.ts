import { create, type DescMessage, type MessageInitShape, toBinary } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { describe, expect, it } from "vitest";

import { CommonErrSchema } from "@gen/error_iface/v1/error_pb";
import { ImportProductStatus, ProductServiceErrSchema } from "@gen/inventory_iface/v1/product_pb";

import { productCheckRows } from "../routes/products/import/check";
import { describeError } from "./errors";
import { serverFieldError } from "./formErrors";
import i18n from "./i18n";
import { formatTypedError, typedErrorFromMessages, typedErrors } from "./typedErrors";

// A Connect error as it arrives from the wire: the message is the stable
// token, the typed error is an encoded detail.
function wireError<D extends DescMessage>(token: string, code: Code, desc: D, init: MessageInitShape<D>): ConnectError {
  const err = new ConnectError(token, code);
  err.details.push({ type: desc.typeName, value: toBinary(desc, create(desc, init)) });
  return err;
}

const skuTaken = () =>
  wireError("product.sku_taken", Code.AlreadyExists, ProductServiceErrSchema, {
    error: { case: "skuTaken", value: { sku: "PCT-500", productId: "p-1", productName: "Paracetamol 500" } },
  });

describe("typed errors", () => {
  it("formats a typed error with its data in id and en, and puts it on its field @ERR-8", async () => {
    await i18n.changeLanguage("id");
    expect(describeError(skuTaken())).toBe("SKU PCT-500 sudah dipakai Paracetamol 500");
    // the form gets the field (the token catalog's, the case names none) + the sentence
    expect(serverFieldError(skuTaken())).toEqual({ field: "sku", message: "SKU PCT-500 sudah dipakai Paracetamol 500" });

    const negative = wireError("product.unit_price_negative", Code.InvalidArgument, CommonErrSchema, {
      error: { case: "invalidField", value: { field: "unit_price", rule: "min", min: 0n } },
    });
    expect(serverFieldError(negative)).toEqual({ field: "unitPrice", message: "Harga jual minimal 0" });
    const required = wireError("product.required", Code.InvalidArgument, CommonErrSchema, {
      error: { case: "invalidField", value: { field: "name", rule: "required" } },
    });
    expect(serverFieldError(required)).toEqual({ field: "name", message: "Nama wajib diisi" });

    const over = wireError("product.labels_over_limit", Code.InvalidArgument, ProductServiceErrSchema, {
      error: { case: "labelsOverLimit", value: { requested: 1250n, max: 300n } },
    });
    expect(describeError(over)).toBe("Terlalu banyak label dalam satu cetakan: 1.250, paling banyak 300. Cetak bertahap.");
    const big = wireError("product_image.image_too_large", Code.InvalidArgument, CommonErrSchema, {
      error: { case: "invalidField", value: { field: "image", rule: "max_bytes", max: 2n << 20n } },
    });
    expect(describeError(big)).toBe("Foto terlalu besar: paling besar 2 MB");

    await i18n.changeLanguage("en");
    expect(describeError(skuTaken())).toBe("SKU PCT-500 is already used by Paracetamol 500");
    expect(describeError(over)).toBe("Too many labels in one print: 1,250, at most 300. Print in batches.");
    const archived = wireError("category.archived", Code.FailedPrecondition, CommonErrSchema, {
      error: { case: "archived", value: { entity: "category", id: "c-1", name: "Vitamin" } },
    });
    expect(describeError(archived)).toBe("Category Vitamin is archived — pick another one");
    // a typed error without a field keeps the catalog's field for its token
    expect(serverFieldError(archived).field).toBe("categoryId");
    await i18n.changeLanguage("id");
  });

  it("shows a hidden server error as the generic text with its reference, never the server's words @ERR-8", async () => {
    await i18n.changeLanguage("id");
    const hidden = wireError("internal.error", Code.Internal, CommonErrSchema, {
      error: { case: "internal", value: { reference: "K7Q2ZP" } },
    });
    expect(describeError(hidden)).toBe("Terjadi kesalahan (kode K7Q2ZP).");
    expect(typedErrors(hidden)[0].reference).toBe("K7Q2ZP");
    // prose from the server (no detail, not a token) is never shown
    expect(describeError(new ConnectError("pq: duplicate key value", Code.Aborted))).toBe(i18n.t("errors.generic"));
    expect(describeError(new ConnectError("unit \"box\" factor must be > 1", Code.InvalidArgument))).toBe(i18n.t("errors.generic"));
    await i18n.changeLanguage("en");
    expect(describeError(hidden)).toBe("Something went wrong (code K7Q2ZP).");
    await i18n.changeLanguage("id");
  });

  it("an import row shows its typed error with data @ERR-11", async () => {
    await i18n.changeLanguage("id");
    const row = {
      row: 0,
      status: ImportProductStatus.ERROR,
      changes: [],
      message: "import.base_unit_differs",
      productError: create(ProductServiceErrSchema, {
        error: { case: "baseUnitDiffers", value: { sku: "BU-9", currentUnit: "tablet", fileUnit: "strip" } },
      }),
    };
    const te = typedErrorFromMessages(undefined, row.productError);
    expect(te && formatTypedError(te)).toBe(
      "Satuan dasar BU-9 adalah tablet, bukan strip. Satuan dasar tidak bisa diubah lewat impor.",
    );
    const parsed = [{ row: 2, sku: "BU-9", name: "Ibuprofen", unit: "strip", unitPrice: 900, prescriptionRequired: false, units: [] }];
    const rows = productCheckRows(parsed as never, parsed as never, { results: [row] } as never, i18n.t, () => ({}), (m) => `raw:${m}`, (r) => {
      const x = typedErrorFromMessages(r.commonError, r.productError);
      return x ? formatTypedError(x) : undefined;
    });
    expect(rows[0].reason).toBe("Satuan dasar BU-9 adalah tablet, bukan strip. Satuan dasar tidak bisa diubah lewat impor.");
  });
});
