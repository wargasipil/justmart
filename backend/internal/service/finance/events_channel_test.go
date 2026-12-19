package finance_test

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/events"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/finance"
)

// An ojol order (Saluran penjualan, card R9) posts its total into the
// channel's wallet as the SALE and the platform's commission out of it as an
// EXPENSE "Komisi ojol" (once, even when redelivered); a refund pays the total
// back and reverses the commission, so the wallet ends where it began.
// acceptance: RESTO-106
func TestEvents_ChannelSalePostsCommission(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	reg := e.registry()
	wallet := e.cash(t, "Dompet GoFood", 0)
	wh := e.defaultWarehouse(t)
	saleID := seedCompletedSale(t, e.db, e.ownerID, wh, 38_000)
	at := time.Now().Add(-time.Hour).Unix()

	id := enqueue(t, e.db, events.TopicSaleCompleted, events.SaleCompleted{
		SaleID: saleID, WarehouseID: wh, PaymentSource: "NON_CASH", AccountID: wallet.Id, Amount: 38_000, OccurredAt: at,
		ChannelName: "GoFood", ChannelCommission: 8_600,
	})
	for i := 0; i < 2; i++ {
		_, err := reg.Apply(context.Background(), e.db, finance.SubscriberName, id)
		require.NoError(t, err)
	}
	sum, n := e.sumKind(t, wallet.Id, pb.EntryKind_ENTRY_KIND_SALE)
	require.Equal(t, int64(38_000), sum)
	require.Equal(t, 1, n)
	sum, n = e.sumKind(t, wallet.Id, pb.EntryKind_ENTRY_KIND_EXPENSE)
	require.Equal(t, int64(-8_600), sum)
	require.Equal(t, 1, n)
	var expense *pb.AccountEntry
	for _, en := range e.entries(t, wallet.Id) {
		if en.Kind == pb.EntryKind_ENTRY_KIND_EXPENSE {
			expense = en
		}
	}
	require.Equal(t, "Komisi ojol", expense.CategoryName)
	require.Equal(t, "Komisi ojol GoFood", expense.Note)
	require.Equal(t, saleID, expense.SaleId)
	var acc model.FinancialAccount
	require.NoError(t, e.db.Where("id = ?", wallet.Id).First(&acc).Error)
	require.Equal(t, int64(29_400), acc.Balance, "what the platform pays out")

	rid := enqueue(t, e.db, events.TopicSaleRefunded, events.SaleRefunded{
		SaleID: saleID, WarehouseID: wh, PaymentSource: "NON_CASH", AccountID: wallet.Id, Amount: 38_000, OccurredAt: at + 60,
		ChannelName: "GoFood", ChannelCommission: 8_600,
	})
	for i := 0; i < 2; i++ {
		_, err := reg.Apply(context.Background(), e.db, finance.SubscriberName, rid)
		require.NoError(t, err)
	}
	sum, _ = e.sumKind(t, wallet.Id, pb.EntryKind_ENTRY_KIND_SALE_REFUND)
	require.Equal(t, int64(-38_000), sum)
	sum, n = e.sumKind(t, wallet.Id, pb.EntryKind_ENTRY_KIND_EXPENSE)
	require.Equal(t, int64(0), sum, "the commission is reversed")
	require.Equal(t, 2, n)
	require.NoError(t, e.db.Where("id = ?", wallet.Id).First(&acc).Error)
	require.Zero(t, acc.Balance)

	// One category, made once.
	var cats int64
	require.NoError(t, e.db.Model(&model.FinanceCategory{}).Where("name = ?", "Komisi ojol").Count(&cats).Error)
	require.Equal(t, int64(1), cats)
}
