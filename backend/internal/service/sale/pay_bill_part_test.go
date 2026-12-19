package sale_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
	"github.com/justmart/backend/internal/service/servicetest"
)

// Card R7 (Meja): Bagi rata's parts and the Pelayan's reach on a sale.

// acceptance: RESTO-76
func TestPayBillPart_OnlyABillSplitEqually(t *testing.T) {
	t.Parallel()
	svc, ctx, db, ownerID := newSaleSvc(t)
	restaurantShop(t, db, 0, common.CounterFlowPayFirst)
	saleID := cartOf(t, svc, ctx, db, ownerID, "pp-1", 30_000, 1)
	_, err := svc.PayBillPart(ctx, connect.NewRequest(&posifacev1.PayBillPartRequest{SaleId: saleID, Method: posifacev1.TenderMethod_TENDER_METHOD_CASH}))
	require.Equal(t, "sale.not_split_equal", tokenOf(err))

	require.NoError(t, db.Model(&model.Sale{}).Where("id = ?", saleID).Update("split_parts", 2).Error)
	_, err = svc.PayBillPart(ctx, connect.NewRequest(&posifacev1.PayBillPartRequest{SaleId: saleID}))
	require.Equal(t, "sale.tender_invalid", tokenOf(err))
	_, err = svc.PayBillPart(ctx, connect.NewRequest(&posifacev1.PayBillPartRequest{SaleId: saleID, Method: posifacev1.TenderMethod_TENDER_METHOD_CASH, Received: 1_000}))
	require.Equal(t, "sale.paid_too_low", tokenOf(err))
	r, err := svc.PayBillPart(ctx, connect.NewRequest(&posifacev1.PayBillPartRequest{SaleId: saleID, Method: posifacev1.TenderMethod_TENDER_METHOD_CASH}))
	require.NoError(t, err)
	require.Equal(t, int64(15_000), r.Msg.Amount)
	require.Zero(t, r.Msg.Change, "0 received = exactly the part")

	// A paid part cannot vanish with a void.
	_, err = svc.VoidSale(ctx, connect.NewRequest(&posifacev1.VoidSaleRequest{SaleId: saleID}))
	require.Equal(t, "sale.bill_part_paid", tokenOf(err))
}

// acceptance: RESTO-78
func TestWaiter_WritesOnlyATablesBill(t *testing.T) {
	t.Parallel()
	svc, ctx, db, ownerID := newSaleSvc(t)
	restaurantShop(t, db, 0, common.CounterFlowPayFirst)
	pid := seedProduct(t, db, "wt-1", "Nasi", 20_000)
	seedStock(t, db, pid, ownerID, 50)
	counter := startDraft(t, svc, ctx)

	u := model.User{Email: "andi@test.local", Name: "Andi", PasswordHash: "x", Role: common.RoleWaiter, Active: true}
	require.NoError(t, db.Create(&u).Error)
	wctx := servicetest.CtxInWarehouse(context.Background(), common.RoleWaiter, u.ID, mainWarehouseID)
	_, err := svc.AddItem(wctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: counter, ProductId: pid, Qty: 1}))
	require.Equal(t, connect.CodePermissionDenied, connect.CodeOf(err))
	require.Equal(t, "sale.waiter_table_only", tokenOf(err))

	area := model.TableArea{WarehouseID: mainWarehouseID, Name: "Dalam", Active: true}
	require.NoError(t, db.Create(&area).Error)
	tbl := model.DiningTable{WarehouseID: mainWarehouseID, AreaID: area.ID, Name: "4", Active: true}
	require.NoError(t, db.Create(&tbl).Error)
	wh := mainWarehouseID
	bill := model.Sale{CashierUserID: u.ID, Status: "DRAFT", WarehouseID: &wh, TableID: &tbl.ID, BillLabel: "A", WaiterUserID: &u.ID}
	require.NoError(t, db.Create(&bill).Error)
	r, err := svc.AddItem(wctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: bill.ID, ProductId: pid, Qty: 2}))
	require.NoError(t, err)
	_, err = svc.SendSale(wctx, connect.NewRequest(&posifacev1.SendSaleRequest{SaleId: bill.ID}))
	require.NoError(t, err)
	require.Equal(t, tbl.ID, r.Msg.Sale.TableId)
}
