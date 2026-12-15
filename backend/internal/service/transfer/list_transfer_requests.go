package transfer

import (
	"context"
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	warehouseifacev1 "github.com/justmart/backend/gen/warehouse_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// requestScope is the filter ListTransferRequests and
// GetTransferRequestsSummary share (the summary filter-parity rule): what the
// caller may read, the warehouse (from OR to; the active one unless a
// warehouse or all_warehouses is given) and the text search.
type requestScope struct {
	access    access
	warehouse string // "" = every warehouse
	query     string
	from, to  int64 // created_at window, unix seconds (0 = unbounded; to exclusive)
}

func (s *RequestService) scope(ctx context.Context, caller auth.Principal, warehouseID string, all bool, query string, from, to int64) (requestScope, error) {
	a, err := loadAccess(ctx, s.db, caller)
	if err != nil {
		return requestScope{}, err
	}
	sc := requestScope{access: a, query: strings.TrimSpace(query), from: from, to: to}
	if !all {
		sc.warehouse = warehouseID
		if sc.warehouse == "" {
			if sc.warehouse, err = common.ResolveWarehouse(ctx, s.db, caller); err != nil {
				return requestScope{}, err
			}
		}
	}
	return sc, nil
}

func (sc requestScope) apply(q *gorm.DB) *gorm.DB {
	q = sc.access.visible(q)
	if sc.warehouse != "" {
		q = q.Where("(transfer_requests.from_warehouse_id = ? OR transfer_requests.to_warehouse_id = ?)", sc.warehouse, sc.warehouse)
	}
	if sc.query != "" {
		p := "%" + sc.query + "%"
		op := common.LikeOp(q)
		q = q.Where("(transfer_requests.request_no "+op+" ? OR transfer_requests.note "+op+" ?)", p, p)
	}
	if sc.from > 0 {
		q = q.Where("transfer_requests.created_at >= ?", time.Unix(sc.from, 0))
	}
	if sc.to > 0 {
		q = q.Where("transfer_requests.created_at < ?", time.Unix(sc.to, 0))
	}
	return q
}

// ListTransferRequests lists the requests the caller may read, newest first,
// optionally one status or only those waiting for the caller's decision.
func (s *RequestService) ListTransferRequests(
	ctx context.Context,
	req *connect.Request[warehouseifacev1.ListTransferRequestsRequest],
) (*connect.Response[warehouseifacev1.ListTransferRequestsResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	sc, err := s.scope(ctx, caller, req.Msg.WarehouseId, req.Msg.AllWarehouses, req.Msg.Query, req.Msg.FromUnix, req.Msg.ToUnix)
	if err != nil {
		return nil, err
	}
	status := statusFromProto(req.Msg.Status)
	filters := func(q *gorm.DB) *gorm.DB {
		q = sc.apply(q)
		if status != "" {
			q = q.Where("transfer_requests.status = ?", status)
		}
		if req.Msg.AwaitingMyApproval {
			q = sc.access.awaiting(q)
		}
		return q
	}
	limit, offset := common.NormPage(req.Msg.Limit, req.Msg.Offset)
	var total int64
	if err := filters(s.db.WithContext(ctx).Model(&model.TransferRequest{})).Count(&total).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	var rows []model.TransferRequest
	if err := filters(s.db.WithContext(ctx).Model(&model.TransferRequest{})).
		Order("transfer_requests.created_at DESC, transfer_requests.id DESC").
		Offset(offset).Limit(limit).Find(&rows).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out, err := s.hydrate(ctx, sc.access, rows, false)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&warehouseifacev1.ListTransferRequestsResponse{Requests: out, Total: int32(total)}), nil
}
