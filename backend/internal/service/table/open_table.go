package table

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/history"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// OpenTable seats guests at a table. A free table gets its first bill, "A":
// a DRAFT sale on it, Makan di sini, opened by the caller (its Pelayan). A
// taken table answers with its bills (resumed): tapping a taken table is how
// service goes on, not an error. The table row is locked, so two waiters
// tapping one free table open one bill.
func (s *TableService) OpenTable(
	ctx context.Context,
	req *connect.Request[posifacev1.OpenTableRequest],
) (*connect.Response[posifacev1.OpenTableResponse], error) {
	caller, wh, err := s.scope(ctx)
	if err != nil {
		return nil, err
	}
	if err := checkGuests(req.Msg.GuestCount); err != nil {
		return nil, err
	}
	resumed := false
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		t, err := findTable(tx, wh, req.Msg.TableId)
		if err != nil {
			return err
		}
		bills, err := openBills(tx, t.ID)
		if err != nil {
			return err
		}
		if len(bills) > 0 {
			resumed = true
			return nil
		}
		uid := caller.UserID
		bill := model.Sale{
			CashierUserID: caller.UserID, Status: common.SaleStatusDraft, WarehouseID: &wh,
			TableID: &t.ID, GuestCount: req.Msg.GuestCount, BillLabel: "A", WaiterUserID: &uid,
			OrderType: "DINE_IN",
		}
		if err := tx.Create(&bill).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		// Riwayat: "Pesanan dibuka di meja" (card HS1).
		return history.Record(ctx, tx, history.DocSale, bill.ID, history.SaleTableOpened, history.D{"table": t.Name, "guests": req.Msg.GuestCount})
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	view, bills, err := s.tableAndBills(ctx, wh, req.Msg.TableId)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&posifacev1.OpenTableResponse{Table: view, Bills: bills, Resumed: resumed}), nil
}
