import { createClient } from "@connectrpc/connect";

import { BackupService } from "@gen/backup_iface/v1/backup_pb";
import { ConnectorService } from "@gen/connector_iface/v1/connector_pb";
import { CustomerService } from "@gen/customer_iface/v1/customer_pb";
import { FinanceService } from "@gen/finance_iface/v1/finance_pb";
import { FinancialStatementService } from "@gen/finance_iface/v1/statement_pb";
import { HealthService } from "@gen/health_iface/v1/health_pb";
import { BatchService } from "@gen/inventory_iface/v1/batch_pb";
import { CategoryService } from "@gen/inventory_iface/v1/category_pb";
import { ManufacturerService } from "@gen/inventory_iface/v1/manufacturer_pb";
import { ModifierService } from "@gen/inventory_iface/v1/modifier_pb";
import { PriceAgreementService } from "@gen/inventory_iface/v1/price_agreement_pb";
import { ProductService } from "@gen/inventory_iface/v1/product_pb";
import { ProductDiscountService } from "@gen/inventory_iface/v1/product_discount_pb";
import { ProductPriceTierService } from "@gen/inventory_iface/v1/product_price_tier_pb";
import { RecipeService } from "@gen/inventory_iface/v1/recipe_pb";
import { StockMovementService } from "@gen/inventory_iface/v1/stock_pb";
import { SupplierService } from "@gen/inventory_iface/v1/supplier_pb";
import { SaleService } from "@gen/pos_iface/v1/sale_pb";
import { ShiftService } from "@gen/pos_iface/v1/shift_pb";
import { PrescriptionService } from "@gen/prescription_iface/v1/prescription_pb";
import { PurchaseOrderService } from "@gen/purchasing_iface/v1/order_pb";
import { PurchasePaymentService } from "@gen/purchasing_iface/v1/payment_pb";
import { PurchaseReceiptService } from "@gen/purchasing_iface/v1/receipt_pb";
import { PurchaseReturnService } from "@gen/purchasing_iface/v1/return_pb";
import { SettingsService } from "@gen/settings_iface/v1/settings_pb";
import { StocktakeService } from "@gen/stocktake_iface/v1/stocktake_pb";
import { UnitService } from "@gen/unit_iface/v1/unit_pb";
import { AuthService } from "@gen/user_iface/v1/auth_pb";
import { UserService } from "@gen/user_iface/v1/users_pb";
import { StockTransferService } from "@gen/warehouse_iface/v1/transfer_pb";
import { TransferRequestService } from "@gen/warehouse_iface/v1/transfer_request_pb";
import { WarehouseService } from "@gen/warehouse_iface/v1/warehouse_pb";

import { transport } from "./transport";

// One client per service, all on the authenticated transport. The
// same list as the old frontend's lib/clients.ts minus the dormant
// BranchService; later cards import what their screens need.
export const healthClient = createClient(HealthService, transport);
export const authClient = createClient(AuthService, transport);
export const userClient = createClient(UserService, transport);
export const supplierClient = createClient(SupplierService, transport);
export const manufacturerClient = createClient(ManufacturerService, transport);
export const categoryClient = createClient(CategoryService, transport);
export const priceAgreementClient = createClient(PriceAgreementService, transport);
export const productDiscountClient = createClient(ProductDiscountService, transport);
export const productPriceTierClient = createClient(ProductPriceTierService, transport);
export const recipeClient = createClient(RecipeService, transport);
export const modifierClient = createClient(ModifierService, transport);
export const productClient = createClient(ProductService, transport);
export const batchClient = createClient(BatchService, transport);
export const stockClient = createClient(StockMovementService, transport);
export const customerClient = createClient(CustomerService, transport);
export const saleClient = createClient(SaleService, transport);
export const shiftClient = createClient(ShiftService, transport);
export const prescriptionClient = createClient(PrescriptionService, transport);
export const purchaseOrderClient = createClient(PurchaseOrderService, transport);
export const purchaseReceiptClient = createClient(PurchaseReceiptService, transport);
export const purchasePaymentClient = createClient(PurchasePaymentService, transport);
export const purchaseReturnClient = createClient(PurchaseReturnService, transport);
export const stocktakeClient = createClient(StocktakeService, transport);
export const warehouseClient = createClient(WarehouseService, transport);
export const stockTransferClient = createClient(StockTransferService, transport);
// Permintaan pindah stok (every role; membership decides the rest).
export const transferRequestClient = createClient(TransferRequestService, transport);
export const settingsClient = createClient(SettingsService, transport);
export const unitClient = createClient(UnitService, transport);
export const backupClient = createClient(BackupService, transport);
export const connectorClient = createClient(ConnectorService, transport);
export const financeClient = createClient(FinanceService, transport);
// SAK EMKM statements, PPh Final tax months and the statement settings.
export const statementClient = createClient(FinancialStatementService, transport);
