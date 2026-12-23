package transfer

import (
	"context"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	warehouseifacev1 "github.com/justmart/backend/gen/warehouse_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// ApproveTransferRequest makes the transfer a waiting request asks for, in one
// transaction: the request row is locked and must still be waiting, the
// caller must be a member of the source (owner/admin always), the source's
// lots of every product are locked and picked FEFO NOW (expired lots stay),
// and every line must be covered (transfer_request.insufficient_stock
// otherwise; nothing moves). The transfer is written by writeTransfer, the
// path CreateTransfer uses, and the request points at it.
func (s *RequestService) ApproveTransferRequest(
	ctx context.Context,
	req *connect.Request[warehouseifacev1.ApproveTransferRequestRequest],
) (*connect.Response[warehouseifacev1.ApproveTransferRequestResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	a, err := loadAccess(ctx, s.db, caller)
	if err != nil {
		return nil, err
	}
	var transferID string
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		r, e := s.loadVisible(ctx, tx, a, req.Msg.Id, true)
		if e != nil {
			return e
		}
		if !a.canDecide(r.FromWarehouseID) {
			return errRequestNotAllowed("approve_transfer_request")
		}
		if r.Status != reqRequested {
			return errRequestNotPending(tx, r.ID)
		}
		var n int64
		if e := tx.Model(&model.Warehouse{}).Where("id IN ? AND active", []string{r.FromWarehouseID, r.ToWarehouseID}).Count(&n).Error; e != nil {
			return connect.NewError(connect.CodeInternal, e)
		}
		if n != 2 {
			return errWarehouseUnusable(tx, "transfer_request.warehouse_inactive", r.FromWarehouseID, r.ToWarehouseID)
		}
		var lines []model.TransferRequestLine
		if e := tx.Where("request_id = ?", r.ID).Order("position ASC").Find(&lines).Error; e != nil {
			return connect.NewError(connect.CodeInternal, e)
		}
		pids := make([]string, 0, len(lines))
		for _, l := range lines {
			pids = append(pids, l.ProductID)
		}
		// Lock every lot of these products before reading their stock, so a
		// sale or another transfer cannot drain them between the pick and
		// the write (same ordered lock CompleteSale takes).
		if e := common.LockBatchesByProduct(tx, pids); e != nil {
			return connect.NewError(connect.CodeInternal, e)
		}
		lots, e := usableLots(ctx, tx, r.FromWarehouseID, pids, time.Now())
		if e != nil {
			return connect.NewError(connect.CodeInternal, e)
		}
		picks, short := allocate(lines, lots)
		if len(short) > 0 || len(picks) == 0 {
			first := lines[0]
			for _, l := range lines {
				if len(short) > 0 && l.ProductID == short[0] {
					first = l
					break
				}
			}
			return errRequestShort(tx, first, lots)
		}
		id, _, e := writeTransfer(ctx, tx, caller.UserID, r.FromWarehouseID, r.ToWarehouseID, r.Note, picks)
		if e != nil {
			return e
		}
		transferID = id
		return decide(tx, r.ID, reqApproved, caller.UserID, map[string]any{"transfer_id": id})
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	out, err := s.one(ctx, a, req.Msg.Id)
	if err != nil {
		return nil, err
	}
	tr, err := NewTransferService(s.db).loadTransfer(ctx, transferID)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&warehouseifacev1.ApproveTransferRequestResponse{Request: out, Transfer: tr}), nil
}
