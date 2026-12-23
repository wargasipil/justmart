package transfer

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	warehouseifacev1 "github.com/justmart/backend/gen/warehouse_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/service/common"
)

// CancelTransferRequest withdraws a waiting request. Only its requester may;
// anyone else who wants it gone rejects it (with a reason).
func (s *RequestService) CancelTransferRequest(
	ctx context.Context,
	req *connect.Request[warehouseifacev1.CancelTransferRequestRequest],
) (*connect.Response[warehouseifacev1.CancelTransferRequestResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	a, err := loadAccess(ctx, s.db, caller)
	if err != nil {
		return nil, err
	}
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		r, e := s.loadVisible(ctx, tx, a, req.Msg.Id, true)
		if e != nil {
			return e
		}
		if r.RequestedBy != caller.UserID {
			return errs.NotAllowed("transfer_request.not_requester", "cancel_transfer_request")
		}
		return decide(tx, r.ID, reqCancelled, caller.UserID, nil)
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	out, err := s.one(ctx, a, req.Msg.Id)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&warehouseifacev1.CancelTransferRequestResponse{Request: out}), nil
}
