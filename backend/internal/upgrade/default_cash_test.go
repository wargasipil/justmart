package upgrade_test

import (
	"context"
	"net/http"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	financev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/gen/finance_iface/v1/financeifacev1connect"
	posv1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/gen/pos_iface/v1/posifacev1connect"
	userv1 "github.com/justmart/backend/gen/user_iface/v1"
	"github.com/justmart/backend/gen/user_iface/v1/userifacev1connect"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/server"
)

// bearer is a client option adding the owner's access token.
func bearer(token string) connect.ClientOption {
	return connect.WithInterceptors(connect.UnaryInterceptorFunc(func(next connect.UnaryFunc) connect.UnaryFunc {
		return func(ctx context.Context, req connect.AnyRequest) (connect.AnyResponse, error) {
			req.Header().Set("Authorization", "Bearer "+token)
			return next(ctx, req)
		}
	}))
}

// acceptance: FIN-41
// A v1.7.0 shop (a year of sales, no Keuangan accounts) boots the new release:
// every active warehouse gets "Kas <warehouse>" at 0 with none of the shop's
// past sales in it (no sale entry anywhere), and the first cash sale after the
// update lands in it for exactly its total.
func TestUpgradeDefaultCashAccountStartsAtZero(t *testing.T) {
	for _, typ := range []string{"pharmacy", "retail"} {
		t.Run(typ, func(t *testing.T) {
			s := newShop(t, typ)
			g := s.open(t)
			require.EqualValues(t, fromSchema, version(t, g, s.driver), "a v1.7.0 database: no Keuangan tables yet")
			var history int64
			require.NoError(t, g.Model(&model.Sale{}).Where("status IN ?", []string{"COMPLETED", "REFUNDED"}).Count(&history).Error)
			require.Greater(t, history, int64(200), "the fixture holds a year of sales")

			app, base := s.boot(t, "v2.0.1")

			var whs []model.Warehouse
			require.NoError(t, app.DB.Where("active = ?", true).Find(&whs).Error)
			require.NotEmpty(t, whs)
			var main model.Warehouse
			for _, w := range whs {
				require.NotNil(t, w.CashAccountID, "warehouse %s got a cash account", w.Name)
				require.Nil(t, w.NonCashAccountID)
				var acc model.FinancialAccount
				require.NoError(t, app.DB.Where("id = ?", *w.CashAccountID).First(&acc).Error)
				require.Equal(t, "Kas "+w.Name, acc.Name)
				require.Zero(t, acc.Balance)
				if w.IsDefault {
					main = w
				}
			}
			require.NotEmpty(t, main.ID)

			// The bus has had time to apply whatever the boot announced:
			// still no sale entry, the history stays out.
			time.Sleep(2 * time.Second)
			var entries int64
			require.NoError(t, app.DB.Model(&model.FinancialAccountEntry{}).Where("kind <> ?", "OPENING_BALANCE").Count(&entries).Error)
			require.Zero(t, entries, "no past sale lands in the new account")
			kas := *main.CashAccountID
			var acc model.FinancialAccount
			require.NoError(t, app.DB.Where("id = ?", kas).First(&acc).Error)
			require.Zero(t, acc.Balance)

			// One cash sale after the update, sold by the owner over the API.
			authc := userifacev1connect.NewAuthServiceClient(http.DefaultClient, base+"/api")
			lr, err := authc.Login(ctxBG(), connect.NewRequest(&userv1.LoginRequest{Email: fixtureOwner, Password: fixturePassword}))
			require.NoError(t, err)
			opt := bearer(lr.Msg.GetAccessToken())
			sales := posifacev1connect.NewSaleServiceClient(http.DefaultClient, base+"/api", opt)
			productID := sellableProduct(t, app, main.ID)
			st, err := sales.StartSale(ctxBG(), connect.NewRequest(&posv1.StartSaleRequest{}))
			require.NoError(t, err)
			saleID := st.Msg.GetSale().GetId()
			added, err := sales.AddItem(ctxBG(), connect.NewRequest(&posv1.AddItemRequest{SaleId: saleID, ProductId: productID, Qty: 1}))
			require.NoError(t, err)
			total := added.Msg.GetSale().GetTotal()
			require.Positive(t, total)
			_, err = sales.CompleteSale(ctxBG(), connect.NewRequest(&posv1.CompleteSaleRequest{
				SaleId: saleID, PaymentSource: posv1.PaymentSource_PAYMENT_SOURCE_CASH, PaidAmount: total}))
			require.NoError(t, err)

			fin := financeifacev1connect.NewFinanceServiceClient(http.DefaultClient, base+"/api", opt)
			var got *financev1.FinancialAccount
			require.Eventually(t, func() bool {
				r, err := fin.GetAccount(ctxBG(), connect.NewRequest(&financev1.GetAccountRequest{Id: kas}))
				if err != nil {
					return false
				}
				got = r.Msg.GetAccount()
				return got.GetBalance() != 0
			}, 20*time.Second, 200*time.Millisecond, "the cash sale reaches Kas")
			require.Equal(t, total, got.GetBalance())
			es, err := fin.ListAccountEntries(ctxBG(), connect.NewRequest(&financev1.ListAccountEntriesRequest{AccountId: kas, Limit: 10}))
			require.NoError(t, err)
			require.Len(t, es.Msg.GetEntries(), 2, "the opening and this one sale")
			require.Equal(t, saleID, es.Msg.GetEntries()[0].GetSaleId())
		})
	}
}

// sellableProduct is an active product with an unexpired lot in stock in the
// warehouse that needs no prescription.
func sellableProduct(t *testing.T, app *server.App, warehouseID string) string {
	t.Helper()
	today := time.Now().Format("2006-01-02")
	var ids []string
	require.NoError(t, app.DB.Raw(`SELECT b.product_id FROM batches b
		JOIN products p ON p.id = b.product_id
		JOIN stock_movements m ON m.batch_id = b.id AND m.warehouse_id = ?
		WHERE p.active = ? AND p.prescription_required = ? AND (b.expiry_date IS NULL OR b.expiry_date > ?)
		GROUP BY b.product_id, b.id HAVING SUM(m.qty) >= 5
		ORDER BY b.product_id LIMIT 1`, warehouseID, true, false, today).Scan(&ids).Error)
	require.NotEmpty(t, ids, "the fixture has a product in stock")
	return ids[0]
}
