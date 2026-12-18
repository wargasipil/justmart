package finance_test

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/events"
	"github.com/justmart/backend/internal/service/finance"
)

// sumKind adds an account's entries of one kind.
func (e *env) sumKind(t *testing.T, accountID string, kind pb.EntryKind) (sum int64, n int) {
	t.Helper()
	for _, en := range e.entries(t, accountID) {
		if en.Kind == kind {
			sum += en.Amount
			n++
		}
	}
	return sum, n
}

// A split bill (restaurant, card R3) posts one SALE entry per account its
// tenders went to, once each even when redelivered, and its refund pays each
// account back.
// acceptance: RESTO-37
func TestEvents_SplitSalePostsPerAccount(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	reg := e.registry()
	kas := e.cash(t, "Kas", 0)
	qris := e.cash(t, "QRIS", 0)
	wh := e.defaultWarehouse(t)
	saleID := seedCompletedSale(t, e.db, e.ownerID, wh, 115_500)
	at := time.Now().Add(-time.Hour).Unix()
	postings := []events.AccountAmount{{AccountID: kas.Id, Amount: 50_000}, {AccountID: qris.Id, Amount: 65_500}}

	id := enqueue(t, e.db, events.TopicSaleCompleted, events.SaleCompleted{
		SaleID: saleID, WarehouseID: wh, PaymentSource: "SPLIT", Amount: 115_500, OccurredAt: at, Postings: postings})
	for i := 0; i < 2; i++ { // the second delivery changes nothing
		_, err := reg.Apply(context.Background(), e.db, finance.SubscriberName, id)
		require.NoError(t, err)
	}
	sum, n := e.sumKind(t, kas.Id, pb.EntryKind_ENTRY_KIND_SALE)
	require.Equal(t, int64(50_000), sum)
	require.Equal(t, 1, n)
	sum, n = e.sumKind(t, qris.Id, pb.EntryKind_ENTRY_KIND_SALE)
	require.Equal(t, int64(65_500), sum)
	require.Equal(t, 1, n)

	rid := enqueue(t, e.db, events.TopicSaleRefunded, events.SaleRefunded{
		SaleID: saleID, WarehouseID: wh, PaymentSource: "SPLIT", OccurredAt: at + 60, Postings: postings})
	_, err := reg.Apply(context.Background(), e.db, finance.SubscriberName, rid)
	require.NoError(t, err)
	sum, _ = e.sumKind(t, kas.Id, pb.EntryKind_ENTRY_KIND_SALE_REFUND)
	require.Equal(t, int64(-50_000), sum)
	sum, _ = e.sumKind(t, qris.Id, pb.EntryKind_ENTRY_KIND_SALE_REFUND)
	require.Equal(t, int64(-65_500), sum)
}
