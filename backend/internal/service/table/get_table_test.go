package table_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
)

// acceptance: RESTO-73
func TestGetTable_BillsWithLines(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	tbl := e.table(t, e.area(t, "Dalam"), "4", 4)
	free := e.get(t, tbl)
	require.Empty(t, free.Bills)
	require.Zero(t, free.Table.BillCount)

	bill := e.open(t, tbl, 2).Bills[0]
	e.add(t, e.ctx, bill.Id, e.dish(t, "ayam", 27_000), 1)
	got := e.get(t, tbl)
	require.Len(t, got.Bills, 1)
	require.Len(t, got.Bills[0].Items, 1)
	require.Equal(t, "Menu ayam", got.Bills[0].Items[0].ProductName)

	// Another outlet's table is not found from this one.
	wh := model.Warehouse{Code: "W2", Name: "Cabang 2", Active: true}
	require.NoError(t, e.db.Create(&wh).Error)
	area := model.TableArea{WarehouseID: wh.ID, Name: "Dalam", Active: true}
	require.NoError(t, e.db.Create(&area).Error)
	theirs := model.DiningTable{WarehouseID: wh.ID, AreaID: area.ID, Name: "4", Active: true}
	require.NoError(t, e.db.Create(&theirs).Error)
	_, err := e.svc.GetTable(e.ctx, connect.NewRequest(&posifacev1.GetTableRequest{TableId: theirs.ID}))
	require.Equal(t, "table.not_found", tokenOf(err))
}
