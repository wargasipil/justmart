package table

import (
	"context"
	"github.com/justmart/backend/internal/errs"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/history"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
	"github.com/justmart/backend/internal/service/sale"
)

// SplitBill moves dishes off a bill (Pisah bill > Per menu): whole lines or
// single portions of a line, to a new bill on the same table (the next
// letter, "B") or to another open bill of it (into_sale_id). Every bill is
// paid on its own; the table stays taken until the last is paid. Moving
// every portion off is refused (table.split_all: nothing would be split), as
// is a bill with a paid part (sale.bill_part_paid) or one split equally
// (table.split_equal_set: undo Bagi rata first).
func (s *TableService) SplitBill(
	ctx context.Context,
	req *connect.Request[posifacev1.SplitBillRequest],
) (*connect.Response[posifacev1.SplitBillResponse], error) {
	caller, wh, err := s.scope(ctx)
	if err != nil {
		return nil, err
	}
	if len(req.Msg.Lines) == 0 {
		return nil, tableErr(connect.CodeInvalidArgument, "table.split_nothing", &posifacev1.TableServiceErr{
			Error: &posifacev1.TableServiceErr_SplitNothing{SplitNothing: &posifacev1.SplitNothingErr{}},
		})
	}
	var tableID string
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		src, err := findBill(tx, wh, req.Msg.SaleId)
		if err != nil {
			return err
		}
		tableID = common.Deref(src.TableID)
		if src.SplitParts > 0 {
			return errSplitEqualSet(src)
		}
		var items []model.SaleItem
		if err := tx.Where("sale_id = ?", src.ID).Order("created_at, id").Find(&items).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		byID := map[string]model.SaleItem{}
		var left int32
		for _, it := range items {
			byID[it.ID] = it
			left += it.Qty
		}
		want := map[string]int32{}
		for _, l := range req.Msg.Lines {
			it, ok := byID[l.ItemId]
			if !ok {
				return errs.NotFound("sale.item_not_found", "sale_item", l.ItemId, "")
			}
			want[l.ItemId] += l.Qty
			if l.Qty <= 0 || want[l.ItemId] > it.Qty {
				return tableErr(connect.CodeInvalidArgument, "table.split_qty_invalid", &posifacev1.TableServiceErr{
					Error: &posifacev1.TableServiceErr_SplitQtyInvalid{SplitQtyInvalid: &posifacev1.SplitQtyInvalidErr{
						ItemId: it.ID, ProductName: productNameOf(tx, it.ProductID), Requested: want[l.ItemId], OnBill: it.Qty,
					}},
				})
			}
			left -= l.Qty
		}
		if left <= 0 {
			return tableErr(connect.CodeFailedPrecondition, "table.split_all", &posifacev1.TableServiceErr{
				Error: &posifacev1.TableServiceErr_SplitAll{SplitAll: &posifacev1.SplitAllErr{}},
			})
		}
		var dst *model.Sale
		if req.Msg.IntoSaleId != "" {
			if dst, err = findBill(tx, wh, req.Msg.IntoSaleId); err != nil {
				return err
			}
			if dst.ID == src.ID || common.Deref(dst.TableID) != tableID {
				return tableErr(connect.CodeInvalidArgument, "table.split_target_invalid", &posifacev1.TableServiceErr{
					Error: &posifacev1.TableServiceErr_SplitTargetInvalid{SplitTargetInvalid: &posifacev1.SplitTargetInvalidErr{}},
				})
			}
			if dst.SplitParts > 0 {
				return errSplitEqualSet(dst)
			}
		} else {
			bills, err := openBills(tx, tableID)
			if err != nil {
				return err
			}
			label := nextLabel(bills)
			if label == "" {
				var tb model.DiningTable
				_ = tx.Select("id", "name").Where("id = ?", tableID).Limit(1).Find(&tb).Error
				return tableErr(connect.CodeFailedPrecondition, "table.too_many_bills", &posifacev1.TableServiceErr{
					Error: &posifacev1.TableServiceErr_TooManyBills{TooManyBills: &posifacev1.TooManyBillsErr{TableId: tableID, TableName: tb.Name, Max: 26}},
				})
			}
			uid := caller.UserID
			dst = &model.Sale{
				CashierUserID: caller.UserID, Status: common.SaleStatusDraft, WarehouseID: &wh,
				TableID: src.TableID, BillLabel: label, WaiterUserID: src.WaiterUserID,
				OrderType: src.OrderType, SentAt: src.SentAt, QueueNo: src.QueueNo,
			}
			if dst.WaiterUserID == nil {
				dst.WaiterUserID = &uid
			}
			if err := tx.Create(dst).Error; err != nil {
				return connect.NewError(connect.CodeInternal, err)
			}
		}
		if err := refuseIfPartPaid(tx, src.ID, dst.ID); err != nil {
			return err
		}
		for _, it := range items {
			if q := want[it.ID]; q > 0 {
				if err := sale.MoveLine(tx, it, q, dst.ID); err != nil {
					return err
				}
			}
		}
		if dst.SentAt == nil && src.SentAt != nil {
			if err := tx.Model(dst).Updates(map[string]any{"sent_at": src.SentAt, "queue_no": src.QueueNo}).Error; err != nil {
				return connect.NewError(connect.CodeInternal, err)
			}
		}
		if err := sale.RecomputeTotals(tx, src.ID); err != nil {
			return err
		}
		// Riwayat on both bills (card HS1).
		if err := history.Record(ctx, tx, history.DocSale, src.ID, history.SaleSplit, history.D{"to_label": dst.BillLabel}); err != nil {
			return err
		}
		if err := history.Record(ctx, tx, history.DocSale, dst.ID, history.SaleSplit, history.D{"from_label": src.BillLabel}); err != nil {
			return err
		}
		return sale.RecomputeTotals(tx, dst.ID)
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	bills, err := s.billsOf(ctx, tableID)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&posifacev1.SplitBillResponse{Bills: bills}), nil
}
