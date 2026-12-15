package e2e

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	customerifacev1 "github.com/justmart/backend/gen/customer_iface/v1"
	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// TestCreditSale_SellOnTempoThenCollect drives the credit-sale flow over the
// wire: a sale on credit with a down payment, two payments received later,
// the "Belum lunas" list and the receivables summary along the way.
// acceptance: CREDIT-13
func TestCreditSale_SellOnTempoThenCollect(t *testing.T) {
	env := SetupEnv(t)
	ctx := context.Background()
	wh := makeWarehouse(env, t, ctx, fmt.Sprintf("CRS%d", time.Now().UnixNano()%100000))
	productID := seedDiscardProduct(env, t, ctx, wh, "credit") // 1_000 per tab
	cust, err := env.Customers.CreateCustomer(ctx, authReq(env, t,
		&customerifacev1.CreateCustomerRequest{Name: fmt.Sprintf("Pelanggan tempo %d", time.Now().UnixNano())}))
	require.NoError(t, err)
	customerID := cust.Msg.Customer.Id

	saleID := startSaleWith(env, t, ctx, wh)
	_, err = env.Sales.AddItem(ctx, whReq(env, t, &posifacev1.AddItemRequest{SaleId: saleID, ProductId: productID, Qty: 10}, wh))
	require.NoError(t, err)
	_, err = env.Sales.SetSaleCustomer(ctx, whReq(env, t, &posifacev1.SetSaleCustomerRequest{SaleId: saleID, CustomerId: customerID}, wh))
	require.NoError(t, err)
	done, err := env.Sales.CompleteSale(ctx, whReq(env, t, &posifacev1.CompleteSaleRequest{
		SaleId: saleID, IsCredit: true, DueDate: time.Now().AddDate(0, 0, 14).Format("2006-01-02"),
		DownPayment: 2_000, PaymentSource: posifacev1.PaymentSource_PAYMENT_SOURCE_CASH, PaidAmount: 2_000}, wh))
	require.NoError(t, err)
	require.Equal(t, int64(8_000), done.Msg.Sale.Outstanding)

	list, err := env.Sales.ListSales(ctx, whReq(env, t, &posifacev1.ListSalesRequest{
		CustomerId: customerID, PaymentStatus: posifacev1.SalePaymentStatus_SALE_PAYMENT_STATUS_UNPAID, Limit: 100}, wh))
	require.NoError(t, err)
	require.Len(t, list.Msg.Sales, 1)
	require.Equal(t, saleID, list.Msg.Sales[0].Id)

	for _, amount := range []int64{3_000, 5_000} {
		_, err = env.Sales.ReceiveSalePayment(ctx, whReq(env, t, &posifacev1.ReceiveSalePaymentRequest{
			SaleId: saleID, Amount: amount, PaymentSource: posifacev1.PaymentSource_PAYMENT_SOURCE_CASH}, wh))
		require.NoError(t, err)
	}
	got, err := env.Sales.GetSale(ctx, whReq(env, t, &posifacev1.GetSaleRequest{Id: saleID}, wh))
	require.NoError(t, err)
	require.Equal(t, posifacev1.SalePaymentStatus_SALE_PAYMENT_STATUS_PAID, got.Msg.Sale.PaymentStatus)
	require.Len(t, got.Msg.Sale.Payments, 2)

	sum, err := env.Sales.GetReceivablesSummary(ctx, whReq(env, t, &posifacev1.GetReceivablesSummaryRequest{CustomerId: customerID}, wh))
	require.NoError(t, err)
	require.Zero(t, sum.Msg.Outstanding)
}
