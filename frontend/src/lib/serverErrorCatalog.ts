// Pure data, no imports: the server-error token catalog, shared by the old
// frontend (lib/serverErrors.ts) and frontend_v2 (imported through its
// `@serverErrorCatalog` alias), so one list serves both while v2 is built.
//
// Maps a backend STABLE token (dotted "<domain>.<reason>" returned by
// common.TokenError on the Go side) to a translated message and, where a form
// field exists, the field to attach it to.
//
// TOKEN CATALOG MIRROR — keep in sync with backend/internal/service/common/errors.go
// (the TokenError(...) call sites). Tokens NOT listed here are still safe: an
// unknown token-shaped message falls back to errors.generic (translateServerError),
// never leaking a raw token or DB-constraint string.
export type ServerErrorEntry = { field?: string; i18nKey: string };

export const SERVER_ERRORS: Record<string, ServerErrorEntry> = {
  // product
  "product.required": { i18nKey: "validation.required" },
  "product.unit_price_negative": { field: "unitPrice", i18nKey: "validation.minValue" },
  "product.sku_taken": { field: "sku", i18nKey: "serverErrors.product.skuTaken" },
  "product.sku_not_printable": { i18nKey: "serverErrors.product.skuNotPrintable" },
  "product.sku_too_wide_for_paper": { i18nKey: "serverErrors.product.skuTooWideForPaper" },
  "product.unit_archived": { i18nKey: "serverErrors.product.unitArchived" },
  "product.expiry_months_invalid": {
    field: "expiryDefaultMonths",
    i18nKey: "serverErrors.product.expiryMonthsInvalid",
  },
  "product.expiry_default_invalid": { i18nKey: "serverErrors.product.expiryDefaultInvalid" },
  // supplier
  "supplier.required": { i18nKey: "validation.required" },
  "supplier.code_taken": { field: "code", i18nKey: "serverErrors.supplier.codeTaken" },
  "supplier.name_taken": { field: "name", i18nKey: "serverErrors.supplier.nameTaken" },
  // manufacturer
  "manufacturer.required": { i18nKey: "validation.required" },
  "manufacturer.code_taken": { field: "code", i18nKey: "serverErrors.manufacturer.codeTaken" },
  "manufacturer.name_taken": { field: "name", i18nKey: "serverErrors.manufacturer.nameTaken" },
  "manufacturer.archived": { i18nKey: "serverErrors.manufacturer.archived" },
  "manufacturer.primary_not_listed": { i18nKey: "serverErrors.manufacturer.primaryNotListed" },
  // category
  "category.required": { field: "name", i18nKey: "validation.required" },
  "category.name_taken": { field: "name", i18nKey: "serverErrors.category.nameTaken" },
  "category.name_too_long": { field: "name", i18nKey: "serverErrors.category.nameTooLong" },
  "category.note_too_long": { field: "note", i18nKey: "serverErrors.category.noteTooLong" },
  "category.parent_invalid": { field: "parent", i18nKey: "serverErrors.category.parentInvalid" },
  "category.parent_not_group": { field: "parent", i18nKey: "serverErrors.category.parentNotGroup" },
  "category.parent_archived": { field: "parent", i18nKey: "serverErrors.category.parentArchived" },
  "category.group_has_subcategories": {
    field: "parent",
    i18nKey: "serverErrors.category.groupHasSubcategories",
  },
  "category.has_products": { i18nKey: "serverErrors.category.hasProducts" },
  "category.food_cost_target_invalid": { field: "foodCostTarget", i18nKey: "serverErrors.category.foodCostTargetInvalid" },
  "category.has_subcategories": { i18nKey: "serverErrors.category.hasSubcategories" },
  "category.archived": { field: "categoryId", i18nKey: "serverErrors.category.archived" },
  "category.not_found": { field: "categoryId", i18nKey: "serverErrors.category.notFound" },
  // price agreement
  "price_agreement.required": { i18nKey: "validation.required" },
  "price_agreement.items_required": { i18nKey: "serverErrors.common.itemsRequired" },
  "price_agreement.price_invalid": { field: "price", i18nKey: "serverErrors.common.amountNegative" },
  "price_agreement.bad_dates": { field: "validUntil", i18nKey: "serverErrors.priceAgreement.badDates" },
  "price_agreement.supplier_missing": { field: "supplierId", i18nKey: "serverErrors.priceAgreement.supplierMissing" },
  "price_agreement.product_missing": { field: "productId", i18nKey: "serverErrors.priceAgreement.productMissing" },
  "price_agreement.exists": { field: "productUnitId", i18nKey: "serverErrors.priceAgreement.exists" },
  // avatar (profile picture upload)
  "avatar.image_required": { i18nKey: "serverErrors.avatar.imageRequired" },
  "avatar.thumb_required": { i18nKey: "serverErrors.avatar.thumbRequired" },
  "avatar.image_too_large": { i18nKey: "serverErrors.avatar.imageTooLarge" },
  "avatar.thumb_too_large": { i18nKey: "serverErrors.avatar.thumbTooLarge" },
  "avatar.content_type_invalid": { i18nKey: "serverErrors.avatar.contentTypeInvalid" },
  // product image (catalog photo upload)
  "product_image.image_required": { i18nKey: "serverErrors.productImage.imageRequired" },
  "product_image.thumb_required": { i18nKey: "serverErrors.productImage.thumbRequired" },
  "product_image.image_too_large": { i18nKey: "serverErrors.productImage.imageTooLarge" },
  "product_image.thumb_too_large": { i18nKey: "serverErrors.productImage.thumbTooLarge" },
  "product_image.content_type_invalid": { i18nKey: "serverErrors.productImage.contentTypeInvalid" },
  // product discount
  "product_discount.product_missing": { i18nKey: "serverErrors.productDiscount.productMissing" },
  "product_discount.value_invalid": { field: "value", i18nKey: "serverErrors.productDiscount.valueInvalid" },
  "product_discount.type_invalid": { i18nKey: "serverErrors.productDiscount.valueInvalid" },
  "product_discount.threshold_invalid": { field: "minQty", i18nKey: "serverErrors.productDiscount.thresholdInvalid" },
  "product_discount.bad_expiry": { field: "expiresAt", i18nKey: "serverErrors.productDiscount.badExpiry" },
  "product_discount.unit_invalid": { field: "minQtyUnitId", i18nKey: "serverErrors.productDiscount.unitInvalid" },

  // product price tier (grosir)
  "product_price_tier.product_missing": { i18nKey: "serverErrors.productPriceTier.productMissing" },
  "product_price_tier.unit_invalid": { field: "productUnitId", i18nKey: "serverErrors.productPriceTier.unitInvalid" },
  "product_price_tier.min_qty_invalid": { field: "minQty", i18nKey: "serverErrors.productPriceTier.minQtyInvalid" },
  "product_price_tier.price_invalid": { field: "price", i18nKey: "serverErrors.productPriceTier.priceInvalid" },
  "product_price_tier.tier_taken": { field: "minQty", i18nKey: "serverErrors.productPriceTier.tierTaken" },
  // warehouse
  "warehouse.required": { i18nKey: "validation.required" },
  "warehouse.name_required": { field: "name", i18nKey: "validation.required" },
  "warehouse.code_taken": { field: "code", i18nKey: "serverErrors.warehouse.codeTaken" },
  // customer
  "customer.name_required": { field: "name", i18nKey: "validation.required" },
  // user
  "user.email_required": { field: "email", i18nKey: "validation.required" },
  "user.password_too_short": { field: "password", i18nKey: "validation.passwordMin" },
  "user.email_taken": { field: "email", i18nKey: "serverErrors.user.emailTaken" },
  // password reset (the /reset page: RedeemPasswordResetToken)
  "password_reset.token_required": { field: "token", i18nKey: "validation.required" },
  "password_reset.password_too_short": { field: "next", i18nKey: "validation.passwordMin" },
  "password_reset.token_invalid": { field: "token", i18nKey: "serverErrors.passwordReset.tokenInvalid" },
  "password_reset.token_used": { field: "token", i18nKey: "serverErrors.passwordReset.tokenUsed" },
  "password_reset.token_expired": { field: "token", i18nKey: "serverErrors.passwordReset.tokenExpired" },
  // auth (change password) — field names match ChangePasswordDialog's form
  "auth.password_too_short": { field: "next", i18nKey: "validation.passwordMin" },
  "auth.current_password_wrong": { field: "current", i18nKey: "serverErrors.auth.currentPasswordWrong" },
  // settings
  "settings.threshold_negative": { field: "lowStockThreshold", i18nKey: "validation.thresholdInvalid" },
  "settings.refund_window_negative": { field: "refundWindowDays", i18nKey: "validation.refundWindowNegative" },
  "settings.app_title_too_long": { field: "appTitle", i18nKey: "validation.appTitleTooLong" },
  "settings.business_type_invalid": { field: "businessType", i18nKey: "validation.businessTypeInvalid" },
  "settings.tunnel_token_invalid": { field: "token", i18nKey: "validation.tunnelTokenInvalid" },
  // The business type lives in config.yaml (business.type), not in Pengaturan.
  "settings.business_type_in_config": { i18nKey: "serverErrors.settings.businessTypeInConfig" },
  // An API of another business pack (e.g. Resep in a retail shop).
  "business.not_in_pack": { i18nKey: "serverErrors.business.notInPack" },
  // stock movement
  "movement.batch_required": { field: "batchId", i18nKey: "validation.required" },
  "movement.qty_zero": { field: "qty", i18nKey: "validation.qtyNonZero" },
  // The movement would take the lot below zero in that warehouse.
  "movement.negative_stock": { field: "qty", i18nKey: "serverErrors.movement.negativeStock" },

  // --- Long-tail (field-less; shown as a specific translated toast). The forms
  // for these domains already validate client-side via Zod; these are the rare
  // server backstops. ---
  // prescription
  "prescription.customer_required": { i18nKey: "validation.required" },
  "prescription.issuer_required": { i18nKey: "validation.required" },
  "prescription.items_required": { i18nKey: "serverErrors.common.itemsRequired" },
  "prescription.expires_before_issued": { i18nKey: "serverErrors.prescription.expiresBeforeIssued" },
  "prescription.fee_negative": { i18nKey: "serverErrors.common.amountNegative" },
  "prescription.qty_invalid": { i18nKey: "serverErrors.common.qtyInvalid" },
  "prescription.item_product_required": { i18nKey: "validation.required" },
  "prescription.already_dispensed": { i18nKey: "serverErrors.prescription.alreadyDispensed" },
  // purchasing
  "purchasing.supplier_required": { i18nKey: "validation.required" },
  "purchasing.items_required": { i18nKey: "serverErrors.common.itemsRequired" },
  "purchasing.qty_invalid": { i18nKey: "serverErrors.common.qtyInvalid" },
  "purchasing.cost_negative": { i18nKey: "serverErrors.common.amountNegative" },
  "purchasing.po_required": { i18nKey: "validation.required" },
  "purchasing.lines_required": { i18nKey: "serverErrors.common.itemsRequired" },
  "purchasing.amount_invalid": { i18nKey: "serverErrors.common.qtyInvalid" },
  "purchasing.po_voided": { i18nKey: "serverErrors.purchasing.poVoided" },
  "purchasing.discount_negative": { i18nKey: "serverErrors.common.discountInvalid" },
  "purchasing.discount_percent_range": { i18nKey: "serverErrors.common.discountInvalid" },
  "purchasing.discount_type_invalid": { i18nKey: "serverErrors.common.discountInvalid" },
  "purchasing.reason_required": { i18nKey: "serverErrors.purchasing.reasonRequired" },
  "purchasing.po_not_returnable": { i18nKey: "serverErrors.purchasing.poNotReturnable" },
  "purchasing.return_exceeds_on_hand": { i18nKey: "serverErrors.purchasing.returnExceedsOnHand" },
  "purchasing.receipt_item_not_found": { i18nKey: "serverErrors.purchasing.receiptItemNotFound" },
  "purchasing.duplicate_line": { i18nKey: "serverErrors.purchasing.duplicateLine" },
  "purchasing.no_batch": { i18nKey: "serverErrors.purchasing.noBatch" },
  // Editing an order (UpdatePurchaseOrder). PurchaseOrder.editable carries the
  // same rule, so the UI only meets these on a race.
  "purchasing.not_editable": { i18nKey: "serverErrors.purchasing.notEditable" },
  "purchasing.edit_has_receipts": { i18nKey: "serverErrors.purchasing.editHasReceipts" },
  // Receiving a delivery (CreateReceipt).
  "purchasing.po_not_receivable": { i18nKey: "serverErrors.purchasing.poNotReceivable" },
  "purchasing.receive_exceeds_remaining": { i18nKey: "serverErrors.purchasing.receiveExceedsRemaining" },
  "purchasing.po_item_not_found": { i18nKey: "serverErrors.purchasing.poItemNotFound" },
  "purchasing.expiry_invalid": { i18nKey: "serverErrors.purchasing.expiryInvalid" },
  "purchasing.received_at_invalid": { i18nKey: "serverErrors.purchasing.receivedAtInvalid" },
  "purchasing.expiry_past": { i18nKey: "serverErrors.purchasing.expiryPast" },
  "purchasing.expiry_required": { i18nKey: "serverErrors.purchasing.expiryRequired" },
  // Cancel-an-accepted-restock guards. Also precomputed onto
  // PurchaseReceipt.cancel_blocked_reason so the UI can disable the action with
  // the same wording it would otherwise have failed with.
  "purchasing.receipt_required": { i18nKey: "validation.required" },
  "purchasing.receipt_lot_consumed": { i18nKey: "serverErrors.purchasing.receiptLotConsumed" },
  "purchasing.receipt_lot_in_stocktake": { i18nKey: "serverErrors.purchasing.receiptLotInStocktake" },
  "purchasing.receipt_cancel_po_closed": { i18nKey: "serverErrors.purchasing.receiptCancelPoClosed" },
  "purchasing.receipt_already_voided": { i18nKey: "serverErrors.purchasing.receiptAlreadyVoided" },
  // Paying a restock order (PayDialog): the day it was paid is never the future.
  "purchasing.paid_on_future": { field: "paidOn", i18nKey: "validation.dateInFuture" },
  // ...and never more than is still owed (owner decision 2026-12-08).
  "purchasing.overpay": { field: "amount", i18nKey: "validation.overpay" },
  // ...and, once the shop keeps a Kas & bank account, names the account it
  // leaves; only the Owner may pay outside them (San, 2026-12-15).
  "purchasing.account_required": { field: "accountId", i18nKey: "serverErrors.purchasing.accountRequired" },
  // finance (Keuangan). The finance forms share field names on purpose so one
  // token lands on the right field in each of them: every "when" field is
  // `date`, every money field `amount`, a transfer's target `toAccountId`.
  // Tokens with no field (archive refusals, an account that vanished or was
  // archived under a picker, the report's range) are translated toasts.
  "finance.type_required": { field: "type", i18nKey: "validation.required" },
  "finance.name_required": { field: "name", i18nKey: "validation.required" },
  "finance.name_taken": { field: "name", i18nKey: "serverErrors.finance.nameTaken" },
  "finance.account_number_required": { field: "accountNumber", i18nKey: "validation.required" },
  "finance.opening_negative": { field: "openingBalance", i18nKey: "serverErrors.common.amountNegative" },
  "finance.date_in_future": { field: "date", i18nKey: "validation.dateInFuture" },
  "finance.amount_invalid": { field: "amount", i18nKey: "serverErrors.finance.amountInvalid" },
  "finance.same_account": { field: "toAccountId", i18nKey: "serverErrors.finance.sameAccount" },
  "finance.note_required": { field: "note", i18nKey: "serverErrors.finance.noteRequired" },
  "finance.direction_required": { i18nKey: "serverErrors.finance.directionRequired" },
  "finance.account_not_found": { i18nKey: "serverErrors.finance.accountNotFound" },
  "finance.account_archived": { i18nKey: "serverErrors.finance.accountArchived" },
  "finance.balance_not_zero": { i18nKey: "serverErrors.finance.balanceNotZero" },
  "finance.account_in_use": { i18nKey: "serverErrors.finance.accountInUse" },
  "finance.range_invalid": { i18nKey: "serverErrors.finance.rangeInvalid" },
  "finance.range_too_long": { i18nKey: "serverErrors.finance.rangeTooLong" },
  "finance.warehouse_not_found": { i18nKey: "serverErrors.finance.warehouseNotFound" },
  "finance.fee_invalid": { field: "fee", i18nKey: "serverErrors.common.amountNegative" },
  "finance.category_required": { field: "categoryId", i18nKey: "validation.required" },
  "finance.category_not_found": { field: "categoryId", i18nKey: "serverErrors.finance.categoryNotFound" },
  "finance.category_kind_mismatch": { field: "categoryId", i18nKey: "serverErrors.finance.categoryNotFound" },
  "finance.category_archived": { field: "categoryId", i18nKey: "serverErrors.finance.categoryArchived" },
  "finance.category_kind_required": { i18nKey: "validation.required" },
  "finance.category_name_taken": { field: "name", i18nKey: "serverErrors.finance.categoryNameTaken" },
  "finance.entry_not_found": { i18nKey: "serverErrors.finance.entryNotFound" },
  "finance.entry_not_reversible": { i18nKey: "serverErrors.finance.entryNotReversible" },
  "finance.entry_already_reversed": { i18nKey: "serverErrors.finance.entryAlreadyReversed" },
  "finance.cash_count_invalid": { i18nKey: "serverErrors.finance.cashCountInvalid" },
  "finance.cash_count_mismatch": { i18nKey: "serverErrors.finance.cashCountInvalid" },
  "finance.cash_count_cash_only": { i18nKey: "serverErrors.finance.cashCountCashOnly" },
  "finance.period_closed": { field: "date", i18nKey: "serverErrors.finance.periodClosed" },
  "finance.close_date_invalid": { field: "closedThrough", i18nKey: "serverErrors.finance.closeDateInvalid" },
  "finance.books_already_closed": { field: "closedThrough", i18nKey: "serverErrors.finance.booksAlreadyClosed" },
  "finance.books_not_closed": { i18nKey: "serverErrors.finance.booksNotClosed" },
  "finance.reason_required": { field: "reason", i18nKey: "validation.required" },
  // fixed assets, PPh Final and the statements (F6c)
  "finance.asset_not_found": { i18nKey: "serverErrors.finance.assetNotFound" },
  "finance.asset_name_required": { field: "name", i18nKey: "serverErrors.finance.assetNameRequired" },
  "finance.asset_date_invalid": { field: "date", i18nKey: "serverErrors.finance.assetDateInvalid" },
  "finance.asset_life_invalid": { field: "usefulLifeMonths", i18nKey: "serverErrors.finance.assetLifeInvalid" },
  "finance.asset_residual_invalid": { field: "residualValue", i18nKey: "serverErrors.finance.assetResidualInvalid" },
  "finance.asset_disposed": { i18nKey: "serverErrors.finance.assetDisposed" },
  "finance.account_required": { field: "accountId", i18nKey: "serverErrors.finance.accountRequired" },
  "finance.tax_overpaid": { field: "amount", i18nKey: "serverErrors.finance.taxOverpaid" },
  "statement.range_invalid": { i18nKey: "serverErrors.finance.rangeInvalid" },
  "statement.range_too_long": { i18nKey: "serverErrors.finance.rangeTooLong" },
  "statement.tax_rate_invalid": { field: "pphFinalRateBp", i18nKey: "serverErrors.finance.taxRateInvalid" },
  "statement.month_invalid": { field: "period", i18nKey: "serverErrors.finance.monthInvalid" },
  "statement.year_invalid": { i18nKey: "serverErrors.finance.yearInvalid" },
  "statement.free_turnover_invalid": { field: "pphFinalFreeTurnover", i18nKey: "serverErrors.finance.freeTurnoverInvalid" },
  "statement.text_too_long": { i18nKey: "serverErrors.finance.textTooLong" },
  // transfer
  "transfer.warehouse_required": { i18nKey: "validation.required" },
  "transfer.same_warehouse": { i18nKey: "serverErrors.transfer.sameWarehouse" },
  "transfer.lines_required": { i18nKey: "serverErrors.common.itemsRequired" },
  "transfer.qty_invalid": { i18nKey: "serverErrors.common.qtyInvalid" },
  // transfer requests (permintaan pindah stok)
  "transfer_request.not_found": { i18nKey: "serverErrors.transferRequest.notFound" },
  "transfer_request.not_allowed": { i18nKey: "serverErrors.transferRequest.notAllowed" },
  "transfer_request.not_pending": { i18nKey: "serverErrors.transferRequest.notPending" },
  "transfer_request.not_requester": { i18nKey: "serverErrors.transferRequest.notRequester" },
  "transfer_request.insufficient_stock": { i18nKey: "serverErrors.transferRequest.insufficientStock" },
  "transfer_request.reason_required": { field: "reason", i18nKey: "validation.required" },
  "transfer_request.duplicate_product": { i18nKey: "serverErrors.transferRequest.duplicateProduct" },
  "transfer_request.product_not_found": { i18nKey: "serverErrors.transferRequest.productNotFound" },
  "transfer_request.warehouse_inactive": { i18nKey: "serverErrors.transferRequest.warehouseInactive" },
  // batch
  "batch.product_required": { i18nKey: "validation.required" },
  "batch.batch_required": { i18nKey: "validation.required" },
  "batch.expiry_invalid": { field: "expiryDate", i18nKey: "serverErrors.batch.expiryInvalid" },
  "batch.expiry_required": { field: "expiryDate", i18nKey: "serverErrors.batch.expiryRequired" },
  "batch.reason_required": { field: "reason", i18nKey: "serverErrors.batch.reasonRequired" },
  "batch.expiry_unchanged": { field: "expiryDate", i18nKey: "serverErrors.batch.expiryUnchanged" },
  "batch.expiry_source_invalid": { i18nKey: "serverErrors.batch.expirySourceInvalid" },
  "batch.sort_invalid": { i18nKey: "serverErrors.batch.sortInvalid" },
  "batch.qty_negative": { i18nKey: "serverErrors.common.amountNegative" },
  "batch.cost_negative": { i18nKey: "serverErrors.common.amountNegative" },
  // stocktake
  "stocktake.count_negative": { i18nKey: "serverErrors.common.amountNegative" },
  "stocktake.disposition_invalid": { i18nKey: "serverErrors.stocktake.dispositionInvalid" },
  "stocktake.write_off_kind_required": { i18nKey: "serverErrors.stocktake.writeOffKindRequired" },
  // unit
  "unit.name_required": { i18nKey: "validation.required" },
  "unit.factor_invalid": { i18nKey: "serverErrors.unit.factorInvalid" },
  // sale (POS)
  "sale.qty_invalid": { i18nKey: "serverErrors.common.qtyInvalid" },
  "sale.fee_negative": { i18nKey: "serverErrors.common.amountNegative" },
  "sale.cart_empty": { i18nKey: "serverErrors.sale.cartEmpty" },
  "sale.paid_too_low": { i18nKey: "serverErrors.sale.paidTooLow" },
  "sale.insufficient_stock": { i18nKey: "serverErrors.sale.insufficientStock" },
  "sale.product_not_sellable": { i18nKey: "serverErrors.sale.productNotSellable" },
  "sale.product_sold_out": { i18nKey: "serverErrors.sale.productSoldOut" },
  "sale.product_not_sold_now": { i18nKey: "serverErrors.sale.productNotSoldNow" },
  // Split payment and open orders (restaurant, card R3).
  "sale.split_not_available": { i18nKey: "serverErrors.sale.splitNotAvailable" },
  "sale.split_with_credit": { i18nKey: "serverErrors.sale.splitWithCredit" },
  "sale.tender_invalid": { i18nKey: "serverErrors.sale.tenderInvalid" },
  "sale.split_one_cash": { i18nKey: "serverErrors.sale.splitOneCash" },
  "sale.split_sum_mismatch": { i18nKey: "serverErrors.sale.splitSumMismatch" },
  "sale.order_name_too_long": { i18nKey: "serverErrors.sale.orderNameTooLong" },
  "sale.order_type_invalid": { i18nKey: "serverErrors.sale.orderTypeInvalid" },
  "sale.order_sent": { i18nKey: "serverErrors.sale.orderSent" },
  "settings.service_charge_invalid": { field: "serviceCharge", i18nKey: "serverErrors.settings.serviceChargeInvalid" },
  "settings.counter_flow_invalid": { i18nKey: "serverErrors.settings.counterFlowInvalid" },
  // Recipe engine (card R2, RecipeService).
  "recipe.product_not_found": { i18nKey: "serverErrors.recipe.productNotFound" },
  "recipe.product_not_item": { i18nKey: "serverErrors.recipe.notItem" },
  "recipe.component_not_found": { field: "component", i18nKey: "serverErrors.recipe.componentNotFound" },
  "recipe.component_archived": { field: "component", i18nKey: "serverErrors.recipe.componentArchived" },
  "recipe.self": { field: "component", i18nKey: "serverErrors.recipe.self" },
  "recipe.component_has_recipe": { field: "component", i18nKey: "serverErrors.recipe.componentHasRecipe" },
  "recipe.used_as_component": { i18nKey: "serverErrors.recipe.usedAsComponent" },
  "recipe.qty_invalid": { field: "qty", i18nKey: "serverErrors.recipe.qtyInvalid" },
  "recipe.component_taken": { field: "component", i18nKey: "serverErrors.recipe.componentTaken" },
  "recipe.line_not_found": { i18nKey: "serverErrors.recipe.lineNotFound" },
  "recipe.target_not_empty": { i18nKey: "serverErrors.recipe.targetNotEmpty" },
  "recipe.source_empty": { i18nKey: "serverErrors.recipe.sourceEmpty" },
  "recipe.sell_days_invalid": { i18nKey: "serverErrors.recipe.sellDaysInvalid" },
  "recipe.sell_time_invalid": { i18nKey: "serverErrors.recipe.sellTimeInvalid" },
  "recipe.min_stock_invalid": { field: "minStock", i18nKey: "serverErrors.recipe.minStockInvalid" },
  "recipe.product_not_ingredient": { i18nKey: "serverErrors.recipe.notIngredient" },
  // Menu options (card R6, ModifierService + the options on a sale line).
  "sale.option_invalid": { i18nKey: "serverErrors.sale.optionInvalid" },
  "sale.option_required": { i18nKey: "serverErrors.sale.optionRequired" },
  "sale.option_too_many": { i18nKey: "serverErrors.sale.optionTooMany" },
  "sale.option_sold_out": { i18nKey: "serverErrors.sale.optionSoldOut" },
  "sale.options_not_available": { i18nKey: "serverErrors.sale.optionsNotAvailable" },
  "sale.stock_expired": { i18nKey: "serverErrors.sale.stockExpired" },
  "sale.discount_negative": { i18nKey: "serverErrors.common.discountInvalid" },
  "sale.discount_percent_range": { i18nKey: "serverErrors.common.discountInvalid" },
  "sale.discount_type_invalid": { i18nKey: "serverErrors.common.discountInvalid" },
  // The draft is gone (24h sweeper / discarded) or already completed/voided.
  // POS recovers from both itself (routes/pos/usePosCart.ts) before a toast
  // would show; any other screen still gets a translated message.
  "sale.not_found": { i18nKey: "serverErrors.sale.notFound" },
  "sale.not_draft": { i18nKey: "serverErrors.sale.notDraft" },
  // credit sales (Tempo) + receiving payments on them
  "sale.credit_customer_required": { i18nKey: "serverErrors.credit.customerRequired" },
  "sale.credit_due_date_required": { field: "dueDate", i18nKey: "serverErrors.credit.dueDateRequired" },
  "sale.credit_due_date_invalid": { field: "dueDate", i18nKey: "serverErrors.credit.dueDateInvalid" },
  "sale.credit_due_date_past": { field: "dueDate", i18nKey: "serverErrors.credit.dueDatePast" },
  "sale.credit_down_payment_invalid": { field: "downPayment", i18nKey: "serverErrors.credit.downPaymentInvalid" },
  "sale.payment_amount_invalid": { field: "amount", i18nKey: "serverErrors.credit.paymentAmountInvalid" },
  "sale.payment_destination_required": { field: "source", i18nKey: "serverErrors.credit.destinationRequired" },
  "sale.not_credit_open": { i18nKey: "serverErrors.credit.notCreditOpen" },
  "sale.already_settled": { i18nKey: "serverErrors.credit.alreadySettled" },
  "sale.overpay": { field: "amount", i18nKey: "validation.overpay" },
  "sale.paid_on_future": { field: "paidOn", i18nKey: "serverErrors.credit.paidOnFuture" },
  "sale.paid_on_before_sale": { field: "paidOn", i18nKey: "serverErrors.credit.paidOnBeforeSale" },
  // backups: schedule + restore (Settings > Cadangan)
  "backup.not_found": { i18nKey: "serverErrors.backup.notFound" },
  "backup.confirm_mismatch": { field: "confirm", i18nKey: "serverErrors.backup.confirmMismatch" },
  "backup.engine_mismatch": { i18nKey: "serverErrors.backup.engineMismatch" },
  "backup.invalid_file": { i18nKey: "serverErrors.backup.invalidFile" },
  "backup.too_new": { i18nKey: "serverErrors.backup.tooNew" },
  "backup.busy": { i18nKey: "serverErrors.backup.busy" },
  "backup.requests_running": { i18nKey: "serverErrors.backup.requestsRunning" },
  "backup.safety_backup_failed": { i18nKey: "serverErrors.backup.safetyBackupFailed" },
  "backup.restore_failed": { i18nKey: "serverErrors.backup.restoreFailed" },
  "backup.rollback_failed": { i18nKey: "serverErrors.backup.rollbackFailed" },
  "backup.time_invalid": { field: "backupTime", i18nKey: "serverErrors.backup.timeInvalid" },
  "backup.keep_days_invalid": { field: "backupKeep", i18nKey: "serverErrors.backup.keepDaysInvalid" },
  "backup.restore_no_pg_tools": { i18nKey: "serverErrors.backup.restoreNoPgTools" },
  "backup.restore_no_createdb": { i18nKey: "serverErrors.backup.restoreNoCreatedb" },
  "backup.restore_not_owner": { i18nKey: "serverErrors.backup.restoreNotOwner" },
  "backup.restore_old_pg_tools": { i18nKey: "serverErrors.backup.restoreOldPgTools" },
  // Buka / Tutup kasir (card R4)
  "shift.required": { i18nKey: "serverErrors.shift.required" },
  "shift.not_open": { i18nKey: "serverErrors.shift.notOpen" },
  "shift.wrong_warehouse": { i18nKey: "serverErrors.shift.wrongWarehouse" },
  "shift.not_found": { i18nKey: "serverErrors.shift.notFound" },
  "shift.drawer_not_found": { i18nKey: "serverErrors.shift.drawerNotFound" },
  "shift.drawer_busy": { i18nKey: "serverErrors.shift.drawerBusy" },
  "shift.drawer_inactive": { i18nKey: "serverErrors.shift.drawerInactive" },
  "shift.no_drawer": { i18nKey: "serverErrors.shift.noDrawer" },
  "shift.drawer_name_required": { field: "name", i18nKey: "serverErrors.shift.drawerNameRequired" },
  "shift.drawer_name_too_long": { field: "name", i18nKey: "serverErrors.shift.drawerNameTooLong" },
  "shift.drawer_name_taken": { field: "name", i18nKey: "serverErrors.shift.drawerNameTaken" },
  "shift.amount_invalid": { field: "amount", i18nKey: "serverErrors.shift.amountInvalid" },
  "shift.note_required": { field: "note", i18nKey: "serverErrors.shift.noteRequired" },
  "shift.note_too_long": { field: "note", i18nKey: "serverErrors.shift.noteTooLong" },
  "shift.direction_required": { i18nKey: "serverErrors.shift.directionRequired" },
  "shift.count_invalid": { i18nKey: "serverErrors.shift.countInvalid" },
};
