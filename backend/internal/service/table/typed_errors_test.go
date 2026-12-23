package table_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/errs"
)

// Typed errors (docs/errors.md, card E5): a Meja refusal names the table, the
// area and the counts the screen needs; a taken name names the other row; a
// field rule carries its limits.
// acceptance: ERR-41
func TestTypedErrors_TableRefusalsCarryData(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	dalam := e.area(t, "Dalam")
	t1 := e.table(t, dalam, "1", 4)
	t2 := e.table(t, dalam, "2", 4)

	// A taken table name names the table that has it.
	_, err := e.svc.CreateTable(e.ctx, connect.NewRequest(&posifacev1.CreateTableRequest{AreaId: dalam, Name: "1", Seats: 2}))
	require.Equal(t, connect.CodeAlreadyExists, connect.CodeOf(err))
	require.Equal(t, "table.name_taken", errs.Token(err))
	tk := errs.CommonOf(err).GetTaken()
	require.Equal(t, "table", tk.GetEntity())
	require.Equal(t, "name", tk.GetField())
	require.Equal(t, t1, tk.GetOtherId())
	require.Equal(t, "1", tk.GetOtherName())

	// Seats out of range: the limits.
	_, err = e.svc.CreateTable(e.ctx, connect.NewRequest(&posifacev1.CreateTableRequest{AreaId: dalam, Name: "9", Seats: 100}))
	f := errs.CommonOf(err).GetInvalidField()
	require.Equal(t, "table.seats_invalid", errs.Token(err))
	require.Equal(t, "seats", f.GetField())
	require.Equal(t, "range", f.GetRule())
	require.EqualValues(t, 99, f.GetMax())

	// An area with tables: its name and how many.
	_, err = e.svc.DeleteArea(e.ctx, connect.NewRequest(&posifacev1.DeleteAreaRequest{Id: dalam}))
	require.Equal(t, connect.CodeFailedPrecondition, connect.CodeOf(err))
	ane, ok := errs.Detail[*posifacev1.TableServiceErr](err)
	require.True(t, ok)
	require.Equal(t, "Dalam", ane.GetAreaNotEmpty().GetAreaName())
	require.EqualValues(t, 2, ane.GetAreaNotEmpty().GetTableCount())

	// A table that is not open names itself.
	_, err = e.svc.SetGuests(e.ctx, connect.NewRequest(&posifacev1.SetGuestsRequest{TableId: t2, GuestCount: 2}))
	require.Equal(t, "table.not_open", errs.Token(err))
	no, _ := errs.Detail[*posifacev1.TableServiceErr](err)
	require.Equal(t, "2", no.GetNotOpen().GetTableName())

	// An open table with a dish: delete / close / move refusals carry it.
	bill := e.open(t, t1, 2).Bills[0]
	dish := e.dish(t, "NG1", 20_000)
	sale := e.add(t, e.ctx, bill.Id, dish, 2)
	_, err = e.svc.DeleteTable(e.ctx, connect.NewRequest(&posifacev1.DeleteTableRequest{Id: t1}))
	hb, _ := errs.Detail[*posifacev1.TableServiceErr](err)
	require.Equal(t, "table.has_open_bill", errs.Token(err))
	require.Equal(t, "1", hb.GetHasOpenBill().GetTableName())
	require.EqualValues(t, 1, hb.GetHasOpenBill().GetBillCount())

	_, err = e.svc.CloseTable(e.ctx, connect.NewRequest(&posifacev1.CloseTableRequest{TableId: t1}))
	ne, _ := errs.Detail[*posifacev1.TableServiceErr](err)
	require.Equal(t, "table.not_empty", errs.Token(err))
	require.EqualValues(t, 1, ne.GetNotEmpty().GetItemCount())

	e.open(t, t2, 1)
	_, err = e.svc.MoveTable(e.ctx, connect.NewRequest(&posifacev1.MoveTableRequest{FromTableId: t1, ToTableId: t2}))
	nf, _ := errs.Detail[*posifacev1.TableServiceErr](err)
	require.Equal(t, "table.not_free", errs.Token(err))
	require.Equal(t, "2", nf.GetNotFree().GetTableName())

	_, err = e.svc.MoveTable(e.ctx, connect.NewRequest(&posifacev1.MoveTableRequest{FromTableId: t1, ToTableId: t1}))
	st, _ := errs.Detail[*posifacev1.TableServiceErr](err)
	require.Equal(t, "table.same_table", errs.Token(err))
	require.Equal(t, "1", st.GetSameTable().GetTableName())

	// Splitting more portions than the bill has: the dish and both counts.
	_, err = e.svc.SplitBill(e.ctx, connect.NewRequest(&posifacev1.SplitBillRequest{
		SaleId: bill.Id, Lines: []*posifacev1.SplitLine{{ItemId: sale.Items[0].Id, Qty: 5}},
	}))
	require.Equal(t, connect.CodeInvalidArgument, connect.CodeOf(err))
	sq, _ := errs.Detail[*posifacev1.TableServiceErr](err)
	require.Equal(t, "Menu NG1", sq.GetSplitQtyInvalid().GetProductName())
	require.EqualValues(t, 5, sq.GetSplitQtyInvalid().GetRequested())
	require.EqualValues(t, 2, sq.GetSplitQtyInvalid().GetOnBill())

	// An unknown table is the shared not-found.
	missing := "00000000-0000-0000-0000-00000000dead"
	_, err = e.svc.OpenTable(e.ctx, connect.NewRequest(&posifacev1.OpenTableRequest{TableId: missing}))
	require.Equal(t, connect.CodeNotFound, connect.CodeOf(err))
	require.Equal(t, "table", errs.CommonOf(err).GetNotFound().GetEntity())
	require.Equal(t, missing, errs.CommonOf(err).GetNotFound().GetId())
}
