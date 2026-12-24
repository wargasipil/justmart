package shift_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/servicetest"
)

// "Oleh" in Kas & bank (card HS1): what a person did at the till reaches
// Keuangan with their name, not as an anonymous automatic entry.
// acceptance: FIN-50
func TestOleh_TillMoneyCarriesWhoDidIt(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	kas := e.cashAccount(t)
	rina := model.User{Email: "rina@oleh.test", Name: "Rina", PasswordHash: "x", Role: "PHARMACIST", Active: true}
	require.NoError(t, e.db.Create(&rina).Error)
	e.ctx = servicetest.CtxAs(context.Background(), "PHARMACIST", rina.ID)

	sh := e.open(t, 100_000)
	sold := e.sell(t, sh.Id, 10_000, 2, cash())
	refunded := e.sell(t, sh.Id, 5_000, 1, cash())
	_, err := e.sales.RefundSale(e.ctx, connect.NewRequest(&posifacev1.RefundSaleRequest{SaleId: refunded.Id, Reason: "salah", ShiftId: sh.Id}))
	require.NoError(t, err)
	e.move(t, sh.Id, true, 20_000, "tambah kembalian")
	e.move(t, sh.Id, false, 7_000, "beli galon")
	_, err = e.svc.CloseShift(e.ctx, connect.NewRequest(&posifacev1.CloseShiftRequest{ShiftId: sh.Id, Coins: 1}))
	require.NoError(t, err)
	e.applyEvents(t)

	var es []model.FinancialAccountEntry
	require.NoError(t, e.db.Where("account_id = ? AND kind <> ?", kas, "OPENING_BALANCE").Order("seq").Find(&es).Error)
	kinds := map[string]int{}
	for _, x := range es {
		kinds[x.Kind]++
		require.NotNil(t, x.ActorID, x.Kind)
		require.Equal(t, rina.ID, *x.ActorID, x.Kind)
	}
	require.Equal(t, map[string]int{"SALE": 2, "SALE_REFUND": 1, "INCOME": 1, "EXPENSE": 1, "ADJUSTMENT": 1}, kinds)
	require.NotEmpty(t, sold.Id)

	// The statement names them.
	st, err := e.fin.ListAccountEntries(e.ctx, connect.NewRequest(&financeifacev1.ListAccountEntriesRequest{AccountId: kas, Limit: 50}))
	require.NoError(t, err)
	for _, x := range st.Msg.Entries {
		if x.Kind == financeifacev1.EntryKind_ENTRY_KIND_SALE {
			require.Equal(t, "Rina", x.ActorName)
		}
	}
}
