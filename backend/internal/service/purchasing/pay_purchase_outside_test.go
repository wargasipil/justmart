package purchasing_test

import (
	"context"
	"errors"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	purchasingifacev1 "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/servicetest"
)

// "Di luar akun" (San, 2026-12-15): once the shop keeps an active Kas & bank
// account, only the owner may record a supplier payment outside the accounts.

func (e *poEnv) adminCtx(t *testing.T) context.Context {
	t.Helper()
	u := model.User{Email: "admin-" + t.Name() + "@test.local", Name: "Admin", PasswordHash: "x", Role: "PHARMACIST", Active: true}
	require.NoError(t, e.db.Create(&u).Error)
	return servicetest.CtxAs(context.Background(), "PHARMACIST", u.ID)
}

// acceptance: RESTOCK-27
func TestPayPurchase_OutsideAccountsIsTheOwners(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	supID := e.seedSupplier(t, "SUP-OUT", "Outside")
	prodID := e.seedProduct(t, "out-sku", "OUT", 1000)
	po := e.createPO(t, supID, prodID, 10, 1000)
	e.sendPO(t, po.Id) // a draft cannot be paid (card BF2)
	admin := e.adminCtx(t)

	// No account yet: anyone may pay without one.
	_, err := e.payments.PayPurchase(admin, connect.NewRequest(&purchasingifacev1.PayPurchaseRequest{PurchaseOrderId: po.Id, Amount: 1000}))
	require.NoError(t, err)

	// An archived account does not count.
	e.seedAccount(t, "Lama", "ARCHIVED")
	_, err = e.payments.PayPurchase(admin, connect.NewRequest(&purchasingifacev1.PayPurchaseRequest{PurchaseOrderId: po.Id, Amount: 1000}))
	require.NoError(t, err)

	// An active one: the admin must name it; the owner may still pay outside.
	bca := e.seedAccount(t, "BCA", "ACTIVE")
	_, err = e.payments.PayPurchase(admin, connect.NewRequest(&purchasingifacev1.PayPurchaseRequest{PurchaseOrderId: po.Id, Amount: 1000}))
	require.Equal(t, connect.CodeFailedPrecondition, connect.CodeOf(err))
	var ce *connect.Error
	require.True(t, errors.As(err, &ce))
	require.Equal(t, "purchasing.account_required", ce.Message())

	_, err = e.payments.PayPurchase(admin, connect.NewRequest(&purchasingifacev1.PayPurchaseRequest{PurchaseOrderId: po.Id, Amount: 1000, AccountId: bca}))
	require.NoError(t, err)

	resp, err := e.payments.PayPurchase(e.ctx, connect.NewRequest(&purchasingifacev1.PayPurchaseRequest{PurchaseOrderId: po.Id, Amount: 2000}))
	require.NoError(t, err)
	// The owner's outside payment still settles the debt.
	require.Equal(t, int64(5000), resp.Msg.PaidAmount)
	require.Equal(t, int64(5000), resp.Msg.Outstanding)
	var pays []model.SupplierPayment
	require.NoError(t, e.db.Where("purchase_order_id = ? AND amount = ?", po.Id, 2000).Find(&pays).Error)
	require.Len(t, pays, 1)
	require.Nil(t, pays[0].AccountID)
}
