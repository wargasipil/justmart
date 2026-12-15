package transfer

import (
	"context"

	"connectrpc.com/connect"

	warehouseifacev1 "github.com/justmart/backend/gen/warehouse_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/model"
)

// GetTransferRequestsSummary counts the requests per status under the list's
// own scope (requestScope), plus the waiting ones this caller may decide
// ("Perlu persetujuan").
func (s *RequestService) GetTransferRequestsSummary(
	ctx context.Context,
	req *connect.Request[warehouseifacev1.GetTransferRequestsSummaryRequest],
) (*connect.Response[warehouseifacev1.GetTransferRequestsSummaryResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	sc, err := s.scope(ctx, caller, req.Msg.WarehouseId, req.Msg.AllWarehouses, req.Msg.Query, req.Msg.FromUnix, req.Msg.ToUnix)
	if err != nil {
		return nil, err
	}
	var rows []struct {
		Status string `gorm:"column:status"`
		N      int32  `gorm:"column:n"`
	}
	if err := sc.apply(s.db.WithContext(ctx).Model(&model.TransferRequest{})).
		Select("transfer_requests.status AS status, COUNT(*) AS n").
		Group("transfer_requests.status").Scan(&rows).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out := &warehouseifacev1.GetTransferRequestsSummaryResponse{}
	for _, r := range rows {
		switch r.Status {
		case reqRequested:
			out.Requested = r.N
		case reqApproved:
			out.Approved = r.N
		case reqRejected:
			out.Rejected = r.N
		case reqCancelled:
			out.Cancelled = r.N
		}
		out.Total += r.N
	}
	var awaiting int64
	if err := sc.access.awaiting(sc.apply(s.db.WithContext(ctx).Model(&model.TransferRequest{}))).
		Count(&awaiting).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out.AwaitingMyApproval = int32(awaiting)
	return connect.NewResponse(out), nil
}
