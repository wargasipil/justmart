package transfer

import (
	"context"

	"connectrpc.com/connect"

	warehouseifacev1 "github.com/justmart/backend/gen/warehouse_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/model"
)

// GetTransferRequest reads one request with its lines; a request outside the
// caller's warehouses is NotFound.
func (s *RequestService) GetTransferRequest(
	ctx context.Context,
	req *connect.Request[warehouseifacev1.GetTransferRequestRequest],
) (*connect.Response[warehouseifacev1.GetTransferRequestResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	a, err := loadAccess(ctx, s.db, caller)
	if err != nil {
		return nil, err
	}
	r, err := s.loadVisible(ctx, s.db, a, req.Msg.Id, false)
	if err != nil {
		return nil, err
	}
	out, err := s.hydrate(ctx, a, []model.TransferRequest{*r}, true)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&warehouseifacev1.GetTransferRequestResponse{Request: out[0]}), nil
}
