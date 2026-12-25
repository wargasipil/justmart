package purchasing_test

import (
	"encoding/json"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	purchasingifacev1 "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/internal/events"
	"github.com/justmart/backend/internal/model"
)

// Keuangan: PayPurchase keeps a payment row and writes the money event in its
// own transaction.

func (e *poEnv) seedAccount(t *testing.T, name, status string) string {
	t.Helper()
	acc := model.FinancialAccount{Type: "BANK", Name: name, AccountNumber: "1", Status: status, CreatedBy: e.ownerID}
	require.NoError(t, e.db.Create(&acc).Error)
	return acc.ID
}

func TestPayPurchase_RecordsHistoryAndEvent(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	supID := e.seedSupplier(t, "SUP-H1", "History supplier")
	prodID := e.seedProduct(t, "ph-sku", "PH product", 1000)
	po := e.createPO(t, supID, prodID, 10, 1000)
	e.sendPO(t, po.Id) // a draft cannot be paid (card BF2)
	bca := e.seedAccount(t, "BCA", "ACTIVE")
	paidOn := time.Now().Add(-48 * time.Hour).Truncate(time.Second)

	_, err := e.payments.PayPurchase(e.ctx, connect.NewRequest(&purchasingifacev1.PayPurchaseRequest{
		PurchaseOrderId: po.Id, Amount: 4000, Note: " transfer 1 ", AccountId: bca, PaidOn: paidOn.Unix(),
	}))
	require.NoError(t, err)

	var pays []model.SupplierPayment
	require.NoError(t, e.db.Where("purchase_order_id = ?", po.Id).Find(&pays).Error)
	require.Len(t, pays, 1)
	require.Equal(t, int64(4000), pays[0].Amount)
	require.Equal(t, bca, *pays[0].AccountID)
	require.Equal(t, "transfer 1", pays[0].Note)
	require.Equal(t, e.ownerID, pays[0].UserID)
	require.Equal(t, paidOn.Unix(), pays[0].PaidAt.Unix())

	var row events.Outbox
	require.NoError(t, e.db.Where("topic = ?", events.TopicSupplierPaymentRecorded).First(&row).Error)
	var ev events.SupplierPaymentRecorded
	require.NoError(t, json.Unmarshal([]byte(row.Payload), &ev))
	require.Equal(t, pays[0].ID, ev.PaymentID)
	require.Equal(t, bca, ev.AccountID)
	require.Equal(t, int64(4000), ev.Amount)
	require.Equal(t, paidOn.Unix(), ev.OccurredAt)
	require.Equal(t, po.WarehouseId, ev.WarehouseID)
}

func TestPayPurchase_WithoutAccountIsStillRecorded(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	supID := e.seedSupplier(t, "SUP-H2", "No account")
	prodID := e.seedProduct(t, "ph2-sku", "PH2", 1000)
	po := e.createPO(t, supID, prodID, 1, 1000)
	e.sendPO(t, po.Id) // a draft cannot be paid (card BF2)
	_, err := e.payments.PayPurchase(e.ctx, connect.NewRequest(&purchasingifacev1.PayPurchaseRequest{PurchaseOrderId: po.Id, Amount: 500}))
	require.NoError(t, err)
	var pay model.SupplierPayment
	require.NoError(t, e.db.Where("purchase_order_id = ?", po.Id).First(&pay).Error)
	require.Nil(t, pay.AccountID)
}

func TestPayPurchase_AccountAndDateRules(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	supID := e.seedSupplier(t, "SUP-H3", "Rules")
	prodID := e.seedProduct(t, "ph3-sku", "PH3", 1000)
	po := e.createPO(t, supID, prodID, 5, 1000)
	e.sendPO(t, po.Id) // a draft cannot be paid (card BF2)
	old := e.seedAccount(t, "Lama", "ARCHIVED")

	cases := []struct {
		req   *purchasingifacev1.PayPurchaseRequest
		code  connect.Code
		token string
	}{
		{&purchasingifacev1.PayPurchaseRequest{PurchaseOrderId: po.Id, Amount: 1, AccountId: "00000000-0000-0000-0000-000000000999"},
			connect.CodeNotFound, "finance.account_not_found"},
		{&purchasingifacev1.PayPurchaseRequest{PurchaseOrderId: po.Id, Amount: 1, AccountId: old},
			connect.CodeFailedPrecondition, "finance.account_archived"},
		{&purchasingifacev1.PayPurchaseRequest{PurchaseOrderId: po.Id, Amount: 1, PaidOn: time.Now().Add(48 * time.Hour).Unix()},
			connect.CodeInvalidArgument, "purchasing.paid_on_future"},
	}
	for _, c := range cases {
		_, err := e.payments.PayPurchase(e.ctx, connect.NewRequest(c.req))
		require.Error(t, err)
		var ce *connect.Error
		require.ErrorAs(t, err, &ce)
		require.Equal(t, c.code, ce.Code())
		require.Equal(t, c.token, ce.Message())
	}
	require.Equal(t, int64(0), e.getPO(t, po.Id).PaidAmount, "a refused payment changes nothing")
	var n int64
	require.NoError(t, e.db.Model(&events.Outbox{}).Where("topic = ?", events.TopicSupplierPaymentRecorded).Count(&n).Error)
	require.Zero(t, n)
}
