package table_test

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
	salesvc "github.com/justmart/backend/internal/service/sale"
)

// acceptance: RESTO-77
func TestCloseTable_OnlyWithoutDishes(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	area := e.area(t, "Dalam")
	empty := e.table(t, area, "1", 2)
	full := e.table(t, area, "2", 2)
	e.open(t, empty, 2)
	bill := e.open(t, full, 2).Bills[0]
	e.add(t, e.ctx, bill.Id, e.dish(t, "nasi", 36_000), 1)

	_, err := e.svc.CloseTable(e.ctx, connect.NewRequest(&posifacev1.CloseTableRequest{TableId: full}))
	require.Equal(t, "table.not_empty", tokenOf(err))
	_, err = e.svc.CloseTable(e.ctx, connect.NewRequest(&posifacev1.CloseTableRequest{TableId: empty}))
	require.NoError(t, err)
	require.Empty(t, e.get(t, empty).Bills)

	// A table's bill is never a cart: not discarded, not swept however old.
	_, err = e.sales.DiscardSale(e.ctx, connect.NewRequest(&posifacev1.DiscardSaleRequest{SaleId: bill.Id}))
	require.Equal(t, "sale.on_table", tokenOf(err))
	old := time.Now().Add(-72 * time.Hour)
	require.NoError(t, e.db.Model(&model.Sale{}).Where("id = ?", bill.Id).UpdateColumn("updated_at", old).Error)
	_, err = salesvc.SweepStaleDrafts(context.Background(), e.db, 24*time.Hour)
	require.NoError(t, err)
	require.Len(t, e.get(t, full).Bills, 1)
}
