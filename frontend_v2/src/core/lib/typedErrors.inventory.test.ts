import { create, type DescMessage, type MessageInitShape, toBinary } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { describe, expect, it } from "vitest";

import { CommonErrSchema } from "@gen/error_iface/v1/error_pb";
import { BatchServiceErrSchema, ImportStockResultSchema, ImportStockStatus } from "@gen/inventory_iface/v1/batch_pb";
import { CategoryServiceErrSchema } from "@gen/inventory_iface/v1/category_pb";
import { PriceAgreementServiceErrSchema } from "@gen/inventory_iface/v1/price_agreement_pb";
import { ProductPriceTierServiceErrSchema } from "@gen/inventory_iface/v1/product_price_tier_pb";
import { StocktakeServiceErrSchema } from "@gen/stocktake_iface/v1/stocktake_pb";
import { TransferRequestServiceErrSchema } from "@gen/warehouse_iface/v1/transfer_request_pb";
import { WarehouseServiceErrSchema } from "@gen/warehouse_iface/v1/warehouse_pb";

import { stockRowReason } from "../routes/stock/import/check";
import { describeError } from "./errors";
import { serverFieldError } from "./formErrors";
import i18n from "./i18n";

// Card E3: the inventory refusals (lots, transfers, opname, warehouses,
// categories, units, pabrik, price agreements, grosir tiers, discounts and the
// stock import's rows) read as sentences with their data, in id and en.

function wireError<D extends DescMessage>(token: string, code: Code, desc: D, init: MessageInitShape<D>): ConnectError {
  const err = new ConnectError(token, code);
  err.details.push({ type: desc.typeName, value: toBinary(desc, create(desc, init)) });
  return err;
}

const lotShort = (batchNumber: string) =>
  wireError("transfer.insufficient_stock", Code.FailedPrecondition, CommonErrSchema, {
    error: {
      case: "lotInsufficientStock",
      value: {
        productId: "p", productName: "Minyak Goreng", batchId: "b", batchNumber,
        warehouseId: "w", warehouseName: "Gudang Utama", unitName: "pcs", available: 5n, requested: 8n,
      },
    },
  });

describe("typed errors: inventory", () => {
  it("lot short stock, opname, transfers, warehouses and prices read with their data @ERR-31", async () => {
    const categoryTaken = wireError("category.name_taken", Code.AlreadyExists, CommonErrSchema, {
      error: { case: "taken", value: { entity: "category", field: "name", value: "minuman", otherId: "c1", otherName: "Minuman" } },
    });
    const unitTaken = wireError("unit.name_taken", Code.AlreadyExists, CommonErrSchema, {
      error: { case: "taken", value: { entity: "unit", field: "name", value: "tablet", otherId: "u1", otherName: "tablet" } },
    });
    const hasProducts = wireError("category.has_products", Code.FailedPrecondition, CategoryServiceErrSchema, {
      error: { case: "hasProducts", value: { categoryId: "c", categoryName: "Teh", productCount: 12n } },
    });
    const draftOpen = wireError("stocktake.draft_open", Code.FailedPrecondition, StocktakeServiceErrSchema, {
      error: { case: "draftOpen", value: { stocktakeId: "s", stocktakeName: "Opname Desember", warehouseName: "Gudang Utama" } },
    });
    const notPending = wireError("transfer_request.not_pending", Code.FailedPrecondition, TransferRequestServiceErrSchema, {
      error: { case: "notPending", value: { requestId: "r", requestNo: "REQ-2026-0003", status: "REJECTED" } },
    });
    const mainWh = wireError("warehouse.default_not_archivable", Code.FailedPrecondition, WarehouseServiceErrSchema, {
      error: { case: "defaultNotArchivable", value: { warehouseId: "w", warehouseName: "Gudang Utama" } },
    });
    const agreement = wireError("price_agreement.exists", Code.AlreadyExists, PriceAgreementServiceErrSchema, {
      error: { case: "exists", value: { agreementId: "a", supplierName: "PBF Sehat", productId: "p", productName: "Amoxicillin 500", unitName: "box" } },
    });
    const tier = wireError("product_price_tier.tier_taken", Code.AlreadyExists, ProductPriceTierServiceErrSchema, {
      error: { case: "tierTaken", value: { tierId: "t", productName: "Mie Goreng", unitName: "dus", minQty: 5, tierPrice: 100000n } },
    });
    const discount = wireError("product_discount.value_invalid", Code.InvalidArgument, CommonErrSchema, {
      error: { case: "invalidField", value: { field: "value", rule: "range", min: 0n, max: 100n } },
    });

    await i18n.changeLanguage("id");
    expect(describeError(lotShort("MG-1"))).toBe("Stok Minyak Goreng lot MG-1 di Gudang Utama tinggal 5 pcs, diminta 8 pcs");
    expect(describeError(lotShort(""))).toBe("Stok Minyak Goreng lot — di Gudang Utama tinggal 5 pcs, diminta 8 pcs");
    expect(serverFieldError(categoryTaken)).toEqual({ field: "name", message: "Nama minuman sudah dipakai Minuman" });
    expect(serverFieldError(unitTaken)).toEqual({ field: "name", message: "Nama tablet sudah dipakai tablet" });
    expect(describeError(hasProducts)).toBe("Kategori Teh masih dipakai 12 produk. Pindahkan dulu sebelum diarsipkan.");
    expect(describeError(draftOpen)).toBe(
      "Gudang Gudang Utama masih punya opname yang berjalan: Opname Desember. Selesaikan atau batalkan dulu.",
    );
    expect(describeError(notPending)).toBe("Permintaan REQ-2026-0003 sudah ditolak, jadi tidak bisa diputuskan lagi");
    expect(describeError(mainWh)).toContain("Gudang Utama adalah gudang utama toko");
    expect(describeError(agreement)).toBe(
      "PBF Sehat sudah punya kesepakatan harga aktif untuk Amoxicillin 500 per box yang tanggal berlakunya bertumpuk. Ubah tanggalnya, atau arsipkan yang lama.",
    );
    expect(describeError(tier).replace(/\s/g, " ")).toBe("Sudah ada harga grosir Mie Goreng mulai 5 dus (Rp 100.000)");
    expect(serverFieldError(discount)).toEqual({ field: "value", message: "Nilai diskon harus antara 0 sampai 100" });
    // The parent refusals carry no field of their own: the token's field (parent) is used.
    const parent = wireError("category.parent_not_group", Code.InvalidArgument, CategoryServiceErrSchema, {
      error: { case: "parentNotGroup", value: { parentId: "c", parentName: "Teh" } },
    });
    expect(serverFieldError(parent)).toEqual({ field: "parent", message: "Teh sendiri sebuah sub-kategori. Pilih kelompok sebagai induk." });

    await i18n.changeLanguage("en");
    expect(describeError(lotShort("MG-1"))).toBe("Only 5 pcs of Minyak Goreng lot MG-1 left in Gudang Utama, 8 pcs asked");
    expect(serverFieldError(categoryTaken).message).toBe("Name minuman is already used by Minuman");
    expect(describeError(notPending)).toBe("Request REQ-2026-0003 is already rejected and cannot be decided again");
    expect(describeError(agreement)).toBe(
      "PBF Sehat already has an active price agreement for Amoxicillin 500 per box whose dates overlap. Change the dates, or archive the old one.",
    );
    await i18n.changeLanguage("id");
  });

  it("a stock import row reads its typed error, never the server's words @ERR-31", async () => {
    await i18n.changeLanguage("id");
    const unit = create(ImportStockResultSchema, {
      row: 0, sku: "PCT-500", status: ImportStockStatus.ERROR, message: "batch.import_unit_not_found",
      batchError: { error: { case: "importUnitNotFound", value: { sku: "PCT-500", productName: "Paracetamol 500", unitName: "box" } } },
    });
    expect(stockRowReason(unit)).toBe("Satuan box tidak ada di Paracetamol 500 (SKU PCT-500)");
    const sku = create(ImportStockResultSchema, {
      row: 1, sku: "NOPE", status: ImportStockStatus.ERROR, message: "batch.import_sku_not_found",
      batchError: { error: { case: "skuNotFound", value: { sku: "NOPE" } } },
    });
    expect(stockRowReason(sku)).toBe("Tidak ada produk dengan SKU NOPE");
    const qty = create(ImportStockResultSchema, {
      row: 2, sku: "X", status: ImportStockStatus.ERROR, message: "batch.import_qty_invalid",
      commonError: { error: { case: "invalidField", value: { field: "quantity", rule: "min", min: 1n } } },
    });
    expect(stockRowReason(qty)).toBe("Jumlah minimal 1");
    // A row an older server refused in prose: the generic text, not the prose.
    const prose = create(ImportStockResultSchema, { row: 3, sku: "Y", status: ImportStockStatus.ERROR, message: "unit \"box\" not found" });
    expect(stockRowReason(prose)).toBe(i18n.t("errors.generic"));
    await i18n.changeLanguage("en");
    expect(stockRowReason(unit)).toBe("Paracetamol 500 (SKU PCT-500) has no unit box");
    await i18n.changeLanguage("id");
  });

  it("an expiry correction that changes nothing names the lot and its date @ERR-31", async () => {
    await i18n.changeLanguage("id");
    const unchanged = wireError("batch.expiry_unchanged", Code.InvalidArgument, BatchServiceErrSchema, {
      error: {
        case: "expiryUnchanged",
        value: { batchId: "b", batchNumber: "LOT-7", productName: "Paracetamol 500", expiryUnix: BigInt(Math.floor(new Date(2030, 0, 31).getTime() / 1000)) },
      },
    });
    expect(describeError(unchanged)).toBe("Kedaluwarsa lot LOT-7 (Paracetamol 500) sudah 31 Jan 2030. Tidak ada yang berubah.");
  });
});
