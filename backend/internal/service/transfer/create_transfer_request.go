package transfer

import (
	"context"
	"errors"
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	warehouseifacev1 "github.com/justmart/backend/gen/warehouse_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// CreateTransferRequest saves "Simpan sebagai permintaan": per-product lines,
// nothing moves. The caller must be a member of the source or the target
// (owner/admin always). Stock is NOT checked here: the source may get the
// goods before someone approves, and approval checks it then.
func (s *RequestService) CreateTransferRequest(
	ctx context.Context,
	req *connect.Request[warehouseifacev1.CreateTransferRequestRequest],
) (*connect.Response[warehouseifacev1.CreateTransferRequestResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	from, to := req.Msg.FromWarehouseId, req.Msg.ToWarehouseId
	if from == "" || to == "" {
		return nil, common.TokenError(connect.CodeInvalidArgument, "transfer.warehouse_required")
	}
	if from == to {
		return nil, common.TokenError(connect.CodeInvalidArgument, "transfer.same_warehouse")
	}
	if len(req.Msg.Lines) == 0 {
		return nil, common.TokenError(connect.CodeInvalidArgument, "transfer.lines_required")
	}
	seen := map[string]bool{}
	pids := make([]string, 0, len(req.Msg.Lines))
	for _, l := range req.Msg.Lines {
		if l.Qty <= 0 {
			return nil, common.TokenError(connect.CodeInvalidArgument, "transfer.qty_invalid")
		}
		if l.ProductId == "" {
			return nil, common.TokenError(connect.CodeInvalidArgument, "transfer_request.product_not_found")
		}
		if seen[l.ProductId] {
			return nil, common.TokenError(connect.CodeInvalidArgument, "transfer_request.duplicate_product")
		}
		seen[l.ProductId] = true
		pids = append(pids, l.ProductId)
	}
	a, err := loadAccess(ctx, s.db, caller)
	if err != nil {
		return nil, err
	}
	if !a.canSee(from, to) {
		return nil, common.TokenError(connect.CodePermissionDenied, "transfer_request.not_allowed")
	}

	var id string
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var n int64
		if e := tx.Model(&model.Warehouse{}).Where("id IN ? AND active", []string{from, to}).Count(&n).Error; e != nil {
			return connect.NewError(connect.CodeInternal, e)
		}
		if n != 2 {
			return common.TokenError(connect.CodeFailedPrecondition, "transfer_request.warehouse_inactive")
		}
		var found int64
		if e := tx.Model(&model.Product{}).Where("id IN ? AND active", pids).Count(&found).Error; e != nil {
			return connect.NewError(connect.CodeInternal, e)
		}
		if int(found) != len(pids) {
			return common.TokenError(connect.CodeFailedPrecondition, "transfer_request.product_not_found")
		}
		no, e := assignRequestNo(tx, time.Now())
		if e != nil {
			return connect.NewError(connect.CodeInternal, e)
		}
		r := model.TransferRequest{
			RequestNo:       no,
			FromWarehouseID: from,
			ToWarehouseID:   to,
			Note:            strings.TrimSpace(req.Msg.Note),
			Status:          reqRequested,
			RequestedBy:     caller.UserID,
		}
		if e := tx.Create(&r).Error; e != nil {
			return connect.NewError(connect.CodeInternal, e)
		}
		for i, l := range req.Msg.Lines {
			line := model.TransferRequestLine{RequestID: r.ID, ProductID: l.ProductId, Qty: l.Qty, Position: int32(i)}
			if e := tx.Create(&line).Error; e != nil {
				return connect.NewError(connect.CodeInternal, e)
			}
		}
		id = r.ID
		return nil
	})
	if err != nil {
		var ce *connect.Error
		if errors.As(err, &ce) {
			return nil, err
		}
		return nil, common.AsConnectErr(err)
	}
	out, err := s.one(ctx, a, id)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&warehouseifacev1.CreateTransferRequestResponse{Request: out}), nil
}
