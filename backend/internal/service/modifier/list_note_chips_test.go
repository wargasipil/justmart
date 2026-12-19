package modifier_test

import (
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/model"
)

// acceptance: RESTO-59
func TestListNoteChips_ThisDishFirstThenTheShop(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	nasi := e.dish(t, "MN-1", "Nasi Goreng", 32000)
	kopi := e.dish(t, "MN-2", "Es Kopi Susu", 22000)
	s := model.Sale{CashierUserID: e.ownerID, Status: "COMPLETED"}
	require.NoError(t, e.db.Create(&s).Error)
	line := func(product, note string, n int, at time.Time) {
		for i := 0; i < n; i++ {
			it := model.SaleItem{SaleID: s.ID, ProductID: product, Qty: 1, BaseQty: 1, UnitFactor: 1, Note: note, CreatedAt: at}
			require.NoError(t, e.db.Create(&it).Error)
		}
	}
	now := time.Now()
	line(nasi, "tanpa bawang", 3, now)
	line(nasi, "pisah saus", 1, now)
	line(kopi, "less ice", 5, now)
	line(kopi, "Tanpa Bawang", 1, now)                   // the same note, another case
	line(kopi, "sudah lama", 9, now.AddDate(0, 0, -100)) // older than 90 days

	r, err := e.svc.ListNoteChips(e.ctx, connect.NewRequest(&inventoryifacev1.ListNoteChipsRequest{ProductId: nasi}))
	require.NoError(t, err)
	require.Equal(t, []string{"tanpa bawang", "pisah saus", "less ice"}, r.Msg.Notes)

	r, err = e.svc.ListNoteChips(e.ctx, connect.NewRequest(&inventoryifacev1.ListNoteChipsRequest{}))
	require.NoError(t, err)
	require.Equal(t, []string{"less ice", "tanpa bawang", "pisah saus"}, r.Msg.Notes)
}
