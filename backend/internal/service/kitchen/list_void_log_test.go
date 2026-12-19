package kitchen_test

import (
	"context"
	"strings"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

func (e env) voidLog(t *testing.T) []*posifacev1.KitchenTicket {
	t.Helper()
	r, err := e.svc.ListVoidLog(e.ctx, connect.NewRequest(&posifacev1.ListVoidLogRequest{}))
	require.NoError(t, err)
	return r.Msg.Tickets
}

// acceptance: RESTO-88
func TestListVoidLog_DishTakenOffAfterFiringIsBatal(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	food := e.category(t, "Makanan")
	coffee := e.category(t, "Kopi")
	e.station(t, "Dapur", posifacev1.StationPrinterKind_STATION_PRINTER_KIND_LAN, food)
	e.station(t, "Bar", posifacev1.StationPrinterKind_STATION_PRINTER_KIND_UNSPECIFIED, coffee)
	nasi := e.dish(t, "Nasi Goreng", food)
	mie := e.dish(t, "Mie Goreng", food)
	kopi := e.dish(t, "Es Kopi", coffee)
	sale := e.send(t, e.ctx, line{nasi, 3}, line{mie, 1}, line{kopi, 2})
	itemOf := func(pid string) string {
		for _, it := range sale.Items {
			if it.ProductId == pid {
				return it.Id
			}
		}
		t.Fatalf("no line for %s", pid)
		return ""
	}

	// A dish added but never sent: taking it off writes nothing.
	extra := e.dish(t, "Kerupuk", food)
	added, err := e.sales.AddItem(e.ctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: sale.Id, ProductId: extra, Qty: 1}))
	require.NoError(t, err)
	for _, it := range added.Msg.Sale.Items {
		if it.ProductId == extra {
			_, err = e.sales.RemoveItem(e.ctx, connect.NewRequest(&posifacev1.RemoveItemRequest{SaleId: sale.Id, ItemId: it.Id}))
			require.NoError(t, err)
		}
	}
	require.Empty(t, e.voidLog(t))

	// Lowered below what the kitchen had: the difference is BATAL, by a
	// cashier, with the reason.
	_, cctx := e.user(t, common.RoleCashier, "Dewi")
	_, err = e.sales.SetItemQuantity(cctx, connect.NewRequest(&posifacev1.SetItemQuantityRequest{SaleId: sale.Id, ItemId: itemOf(nasi), Qty: 1, Reason: "tamu ganti pesanan"}))
	require.NoError(t, err)
	// Removed: the whole dish, at the station that had it.
	_, err = e.sales.RemoveItem(e.ctx, connect.NewRequest(&posifacev1.RemoveItemRequest{SaleId: sale.Id, ItemId: itemOf(kopi)}))
	require.NoError(t, err)

	log := e.voidLog(t)
	require.Len(t, log, 2)
	// Newest first: the coffee at the Bar, then the rice at the Dapur.
	require.Equal(t, posifacev1.TicketKind_TICKET_KIND_VOID, log[0].Kind)
	require.Equal(t, "Bar", log[0].StationName)
	require.Equal(t, int32(2), log[0].Lines[0].Qty)
	require.Equal(t, "Dapur", log[1].StationName)
	require.Equal(t, "Nasi Goreng", log[1].Lines[0].ProductName)
	require.Equal(t, int32(2), log[1].Lines[0].Qty)
	require.Equal(t, "Dewi", log[1].ActorName)
	require.Equal(t, "tamu ganti pesanan", log[1].Reason)
	require.Equal(t, sale.Id, log[1].SaleId)
	require.Equal(t, int64(40_000), log[1].Lines[0].Amount) // 2 x 20.000
	require.False(t, log[1].Lines[0].Cooked)                // belum dimasak
	sum, err := e.svc.ListVoidLog(e.ctx, connect.NewRequest(&posifacev1.ListVoidLogRequest{Limit: 1}))
	require.NoError(t, err)
	require.Len(t, sum.Msg.Tickets, 1)
	require.Equal(t, int64(80_000), sum.Msg.TotalAmount) // the range, not the page
	require.Len(t, sum.Msg.ByActor, 2)
	// The BATAL tickets show on the kitchen screen ("Oke" closes them) and
	// print where the station prints.
	require.Equal(t, posifacev1.TicketStatus_TICKET_STATUS_OPEN, log[1].Status)
	require.Equal(t, posifacev1.TicketPrintState_TICKET_PRINT_STATE_PENDING, log[1].PrintState)
	_, err = e.svc.Printer().PrintPending(e.ctx)
	require.NoError(t, err)
	var batal string
	for _, j := range e.printed.all() {
		if j.station == "Dapur" && strings.Contains(j.payload, "BATAL") {
			batal = j.payload
		}
	}
	require.Contains(t, batal, "alasan: tamu ganti pesanan")
	require.Contains(t, batal, "oleh Dewi")

	// The rest is still on its line: fired 1, so raising to 2 sends one more.
	got, err := e.sales.GetSale(e.ctx, connect.NewRequest(&posifacev1.GetSaleRequest{Id: sale.Id}))
	require.NoError(t, err)
	for _, it := range got.Msg.Sale.Items {
		if it.ProductId == nasi {
			require.Equal(t, int32(1), it.FiredQty)
		}
	}
	_, err = e.sales.SetItemQuantity(e.ctx, connect.NewRequest(&posifacev1.SetItemQuantityRequest{SaleId: sale.Id, ItemId: itemOf(nasi), Qty: 2}))
	require.NoError(t, err)
	_, err = e.sales.SendSale(e.ctx, connect.NewRequest(&posifacev1.SendSaleRequest{SaleId: sale.Id}))
	require.NoError(t, err)
	ts := e.saleTickets(t, sale.Id).Tickets
	last := ts[len(ts)-1]
	require.Equal(t, posifacev1.TicketKind_TICKET_KIND_ORDER, last.Kind)
	require.Equal(t, int32(1), last.Lines[0].Qty)

	// A reason too long is refused.
	_, err = e.sales.RemoveItem(e.ctx, connect.NewRequest(&posifacev1.RemoveItemRequest{SaleId: sale.Id, ItemId: itemOf(mie), Reason: strings.Repeat("x", 200)}))
	require.Equal(t, "kitchen.reason_too_long", tokenOf(err))
}

// acceptance: RESTO-88
func TestListVoidLog_PelayanAndCancelledOrders(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	nasi := e.dish(t, "Nasi Goreng", "")
	mie := e.dish(t, "Mie Goreng", "")
	// A Pelayan on a table's bill may take a fired dish off too.
	area := model.TableArea{WarehouseID: e.mainWH, Name: "Dalam", Active: true}
	require.NoError(t, e.db.Create(&area).Error)
	table := model.DiningTable{WarehouseID: e.mainWH, AreaID: area.ID, Name: "4", Active: true}
	require.NoError(t, e.db.Create(&table).Error)
	wid, wctx := e.user(t, common.RoleWaiter, "Andi")
	bill := model.Sale{CashierUserID: wid, Status: common.SaleStatusDraft, WarehouseID: &e.mainWH, TableID: &table.ID, WaiterUserID: &wid, OrderType: "DINE_IN"}
	require.NoError(t, e.db.Create(&bill).Error)
	for _, p := range []string{nasi, mie} {
		_, err := e.sales.AddItem(wctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: bill.ID, ProductId: p, Qty: 1}))
		require.NoError(t, err)
	}
	sent, err := e.sales.SendSale(wctx, connect.NewRequest(&posifacev1.SendSaleRequest{SaleId: bill.ID}))
	require.NoError(t, err)
	tk := e.saleTickets(t, bill.ID).Tickets[0]
	require.Equal(t, "4", tk.TableName)
	require.Equal(t, "Andi", tk.WaiterName)
	e.finish(t, tk.Id) // the kitchen had cooked it
	_, err = e.sales.RemoveItem(wctx, connect.NewRequest(&posifacev1.RemoveItemRequest{SaleId: bill.ID, ItemId: sent.Msg.Sale.Items[0].Id, Reason: "salah catat"}))
	require.NoError(t, err)
	log := e.voidLog(t)
	require.Len(t, log, 1)
	require.Equal(t, "Andi", log[0].ActorName)
	require.Equal(t, "4", log[0].TableName)
	require.True(t, log[0].Lines[0].Cooked) // sudah dimasak

	// Cancelling a sent counter order cancels each fired dish.
	order := e.send(t, e.ctx, line{nasi, 2}, line{mie, 1})
	_, err = e.sales.VoidSale(e.ctx, connect.NewRequest(&posifacev1.VoidSaleRequest{SaleId: order.Id, Reason: "tamu pergi"}))
	require.NoError(t, err)
	log = e.voidLog(t)
	require.Len(t, log, 2)
	require.Equal(t, order.Id, log[0].SaleId)
	require.Len(t, log[0].Lines, 2)
	require.Equal(t, "tamu pergi", log[0].Reason)

	// Every role reads the void log: the kitchen and the Pelayan included.
	_, kctx := e.user(t, common.RoleKitchen, "Koki")
	for _, ctx := range []context.Context{kctx, wctx} {
		r, err := e.svc.ListVoidLog(ctx, connect.NewRequest(&posifacev1.ListVoidLogRequest{}))
		require.NoError(t, err)
		require.Equal(t, int32(2), r.Msg.Total)
	}
}
