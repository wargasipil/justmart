package auth_test

import (
	"sort"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/justmart/backend/internal/auth"
	// Registers every service descriptor BuildPolicy walks (the server's
	// whole graph), so this test sees every RPC of the app.
	_ "github.com/justmart/backend/internal/server"
)

// The restaurant roles (R1) reach exactly what they are given, nothing by
// default: every RPC lists its roles, so a new role starts with no access.
// Pelayan (WAITER) never takes money, Dapur (KITCHEN) only works the kitchen
// screen; in R1 both may only pick their session warehouse (and their own
// account, which is open to every signed-in role). Tables (R7) widened the
// Pelayan's list; the kitchen screen (R8) widens Dapur's: update it with them.
// acceptance: RESTO-3
func TestRestaurantRolesPolicy_OnlyWhatTheyAreGiven(t *testing.T) {
	t.Parallel()
	policy := auth.BuildPolicy()

	granted := func(role string) []string {
		var out []string
		for proc, p := range policy {
			if _, ok := p.AllowedRoles[role]; ok {
				out = append(out, proc)
			}
		}
		sort.Strings(out)
		return out
	}
	// Dapur (card R8): the kitchen screen (tickets, Selesai, strike, Kembalikan,
	// Cetak ulang), the stations it filters by, an order's tickets and the void
	// log (every role sees it). Never a sale, never money.
	base := []string{
		// Every role uses the phone app and is told of its new versions (JMF17).
		"/settings_iface.v1.SettingsService/GetPhoneAppUpdate",
		"/warehouse_iface.v1.WarehouseService/ListUserWarehouses",
		"/warehouse_iface.v1.WarehouseService/SetDefaultWarehouse",
	}
	want := []string{
		"/pos_iface.v1.KitchenService/FinishTicket",
		"/pos_iface.v1.KitchenService/GetKitchenSetup",
		"/pos_iface.v1.KitchenService/ListSaleTickets",
		"/pos_iface.v1.KitchenService/ListTickets",
		"/pos_iface.v1.KitchenService/ListVoidLog",
		"/pos_iface.v1.KitchenService/ReopenTicket",
		"/pos_iface.v1.KitchenService/ReprintTicket",
		"/pos_iface.v1.KitchenService/StrikeLine",
	}
	want = append(want, base...)
	sort.Strings(want)
	require.Equal(t, want, granted("KITCHEN"))
	// Pelayan (Meja, card R7): the floor (tables, bills on them, split, move,
	// merge, Minta bill), the menu the phone order screen reads, and the
	// writes on a TABLE's bill (sale.waiter_table_only): add, change, remove
	// dishes, send them to the kitchen. Never a payment.
	waiter := append([]string{
		"/inventory_iface.v1.CategoryService/ListCategories",
		"/inventory_iface.v1.ModifierService/GetOptions",
		"/inventory_iface.v1.ModifierService/ListNoteChips",
		"/inventory_iface.v1.ProductService/ListProducts",
		"/inventory_iface.v1.RecipeService/GetPortions",
		"/inventory_iface.v1.StockMovementService/GetStockLevels",
		// Dapur (card R8): Siap orders (the bell), Diantar, an order's tickets,
		// Cetak ulang, the stations and the void log.
		"/pos_iface.v1.KitchenService/GetKitchenSetup",
		"/pos_iface.v1.KitchenService/ListReady",
		"/pos_iface.v1.KitchenService/ListSaleTickets",
		"/pos_iface.v1.KitchenService/ListVoidLog",
		"/pos_iface.v1.KitchenService/MarkServed",
		"/pos_iface.v1.KitchenService/ReprintTicket",
		"/pos_iface.v1.SaleService/AddItem",
		"/pos_iface.v1.SaleService/GetSale",
		// The order's Riwayat, same access as GetSale (card HS1).
		"/pos_iface.v1.SaleService/ListSaleEvents",
		"/pos_iface.v1.SaleService/RemoveItem",
		"/pos_iface.v1.SaleService/SendSale",
		"/pos_iface.v1.SaleService/SetItemOptions",
		"/pos_iface.v1.SaleService/SetItemQuantity",
		"/pos_iface.v1.TableService/CloseTable",
		"/pos_iface.v1.TableService/GetFloor",
		"/pos_iface.v1.TableService/GetTable",
		"/pos_iface.v1.TableService/MergeTables",
		"/pos_iface.v1.TableService/MoveTable",
		"/pos_iface.v1.TableService/OpenTable",
		"/pos_iface.v1.TableService/RequestBill",
		"/pos_iface.v1.TableService/SetGuests",
		"/pos_iface.v1.TableService/SplitBill",
		"/pos_iface.v1.TableService/SplitEqual",
		"/settings_iface.v1.SettingsService/GetCheckoutSettings",
		// The receipt header / footer + logo the phone's Bluetooth receipt
		// prints (card JMF14-S): reads only, Set stays the Pemilik's.
		"/settings_iface.v1.SettingsService/GetReceiptLogo",
		"/settings_iface.v1.SettingsService/GetReceiptSettings",
	}, base...)
	sort.Strings(waiter)
	require.Equal(t, waiter, granted("WAITER"))

	// Never the till, payments, refunds or Keuangan (explicit, so the intent
	// survives a widened grant list).
	for _, proc := range []string{
		"/pos_iface.v1.SaleService/CompleteSale",
		"/pos_iface.v1.SaleService/ReceiveSalePayment",
		"/pos_iface.v1.SaleService/RefundSale",
		"/pos_iface.v1.SaleService/PayBillPart",
		"/pos_iface.v1.SaleService/StartSale",
		"/pos_iface.v1.SaleService/DiscardSale",
		"/pos_iface.v1.SaleService/VoidSale",
		"/pos_iface.v1.TableService/SetTableSettings",
		"/pos_iface.v1.TableService/CreateTable",
		"/purchasing_iface.v1.PurchasePaymentService/PayPurchase",
	} {
		if p, ok := policy[proc]; ok {
			require.NotContains(t, p.AllowedRoles, "WAITER", proc)
			require.NotContains(t, p.AllowedRoles, "KITCHEN", proc)
		}
	}
	for proc, p := range policy {
		if strings.HasPrefix(proc, "/finance_iface.v1.") {
			require.NotContains(t, p.AllowedRoles, "WAITER", proc)
			require.NotContains(t, p.AllowedRoles, "KITCHEN", proc)
		}
	}
	require.Contains(t, policy, "/pos_iface.v1.SaleService/CompleteSale")
}
