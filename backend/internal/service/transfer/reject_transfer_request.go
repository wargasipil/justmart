package transfer

import (
	"context"
	"strings"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	warehouseifacev1 "github.com/justmart/backend/gen/warehouse_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/service/common"
)

// RejectTransferRequest turns a waiting request down with a reason (required).
// Same rule as approving: a member of the source, owner/admin always.
func (s *RequestService) RejectTransferRequest(
	ctx context.Context,
	req *connect.Request[warehouseifacev1.RejectTransferRequestRequest],
) (*connect.Response[warehouseifacev1.RejectTransferRequestResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	reason := strings.TrimSpace(req.Msg.Reason)
	if reason == "" {
		return nil, common.TokenError(connect.CodeInvalidArgument, "transfer_request.reason_required")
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
		if !a.canDecide(r.FromWarehouseID) {
			return common.TokenError(connect.CodePermissionDenied, "transfer_request.not_allowed")
		}
		return decide(tx, r.ID, reqRejected, caller.UserID, map[string]any{"reject_reason": reason})
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	out, err := s.one(ctx, a, req.Msg.Id)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&warehouseifacev1.RejectTransferRequestResponse{Request: out}), nil
}
