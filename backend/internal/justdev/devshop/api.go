package devshop

import (
	"context"
	"net/http"

	"connectrpc.com/connect"

	"github.com/justmart/backend/gen/customer_iface/v1/customerifacev1connect"
	"github.com/justmart/backend/gen/finance_iface/v1/financeifacev1connect"
	"github.com/justmart/backend/gen/inventory_iface/v1/inventoryifacev1connect"
	"github.com/justmart/backend/gen/pos_iface/v1/posifacev1connect"
	"github.com/justmart/backend/gen/prescription_iface/v1/prescriptionifacev1connect"
	"github.com/justmart/backend/gen/purchasing_iface/v1/purchasingifacev1connect"
	"github.com/justmart/backend/gen/settings_iface/v1/settingsifacev1connect"
	"github.com/justmart/backend/gen/user_iface/v1/userifacev1connect"
	"github.com/justmart/backend/gen/warehouse_iface/v1/warehouseifacev1connect"
)

// api is the shop's Connect API as one signed-in user, optionally pinned to a
// warehouse (the X-Warehouse-Id header the SPA sends for the active one).
type api struct {
	token string

	Auth          userifacev1connect.AuthServiceClient
	Users         userifacev1connect.UserServiceClient
	Warehouses    warehouseifacev1connect.WarehouseServiceClient
	Transfers     warehouseifacev1connect.StockTransferServiceClient
	Products      inventoryifacev1connect.ProductServiceClient
	Batches       inventoryifacev1connect.BatchServiceClient
	Suppliers     inventoryifacev1connect.SupplierServiceClient
	Tiers         inventoryifacev1connect.ProductPriceTierServiceClient
	Categories    inventoryifacev1connect.CategoryServiceClient
	Recipes       inventoryifacev1connect.RecipeServiceClient
	Customers     customerifacev1connect.CustomerServiceClient
	Sales         posifacev1connect.SaleServiceClient
	Tables        posifacev1connect.TableServiceClient
	Kitchen       posifacev1connect.KitchenServiceClient
	Channels      posifacev1connect.ChannelServiceClient
	POs           purchasingifacev1connect.PurchaseOrderServiceClient
	Receipts      purchasingifacev1connect.PurchaseReceiptServiceClient
	Payments      purchasingifacev1connect.PurchasePaymentServiceClient
	Finance       financeifacev1connect.FinanceServiceClient
	Prescriptions prescriptionifacev1connect.PrescriptionServiceClient
	Settings      settingsifacev1connect.SettingsServiceClient
}

func newAPI(base, token, warehouseID string) *api {
	u := base + "/api"
	hc := http.DefaultClient
	opt := connect.WithInterceptors(headers(token, warehouseID))
	return &api{
		token:         token,
		Auth:          userifacev1connect.NewAuthServiceClient(hc, u, opt),
		Users:         userifacev1connect.NewUserServiceClient(hc, u, opt),
		Warehouses:    warehouseifacev1connect.NewWarehouseServiceClient(hc, u, opt),
		Transfers:     warehouseifacev1connect.NewStockTransferServiceClient(hc, u, opt),
		Products:      inventoryifacev1connect.NewProductServiceClient(hc, u, opt),
		Batches:       inventoryifacev1connect.NewBatchServiceClient(hc, u, opt),
		Suppliers:     inventoryifacev1connect.NewSupplierServiceClient(hc, u, opt),
		Tiers:         inventoryifacev1connect.NewProductPriceTierServiceClient(hc, u, opt),
		Categories:    inventoryifacev1connect.NewCategoryServiceClient(hc, u, opt),
		Recipes:       inventoryifacev1connect.NewRecipeServiceClient(hc, u, opt),
		Customers:     customerifacev1connect.NewCustomerServiceClient(hc, u, opt),
		Sales:         posifacev1connect.NewSaleServiceClient(hc, u, opt),
		Tables:        posifacev1connect.NewTableServiceClient(hc, u, opt),
		Kitchen:       posifacev1connect.NewKitchenServiceClient(hc, u, opt),
		Channels:      posifacev1connect.NewChannelServiceClient(hc, u, opt),
		POs:           purchasingifacev1connect.NewPurchaseOrderServiceClient(hc, u, opt),
		Receipts:      purchasingifacev1connect.NewPurchaseReceiptServiceClient(hc, u, opt),
		Payments:      purchasingifacev1connect.NewPurchasePaymentServiceClient(hc, u, opt),
		Finance:       financeifacev1connect.NewFinanceServiceClient(hc, u, opt),
		Prescriptions: prescriptionifacev1connect.NewPrescriptionServiceClient(hc, u, opt),
		Settings:      settingsifacev1connect.NewSettingsServiceClient(hc, u, opt),
	}
}

func headers(token, warehouseID string) connect.UnaryInterceptorFunc {
	return func(next connect.UnaryFunc) connect.UnaryFunc {
		return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
			if token != "" {
				req.Header().Set("Authorization", "Bearer "+token)
			}
			if warehouseID != "" {
				req.Header().Set("X-Warehouse-Id", warehouseID)
			}
			return next(ctx, req)
		}
	}
}

// seedErr is a failed seeding RPC, panicked by must and recovered by Seed so
// the plan reads as a straight list of steps.
type seedErr struct {
	what string
	err  error
}

func (e seedErr) Error() string { return e.what + ": " + e.err.Error() }

// must unwraps an RPC result or aborts the seed with what failed.
func must[T any](res *connect.Response[T], err error) func(what string) *T {
	return func(what string) *T {
		if err != nil {
			panic(seedErr{what, err})
		}
		return res.Msg
	}
}

func req[T any](m *T) *connect.Request[T] { return connect.NewRequest(m) }
