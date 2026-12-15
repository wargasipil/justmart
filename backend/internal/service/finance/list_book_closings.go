package finance

import (
	"context"

	"connectrpc.com/connect"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// ListBookClosings pages the Tutup buku log (every close and reopen, with the
// reopen reasons), newest first.
func (s *FinanceService) ListBookClosings(
	ctx context.Context,
	req *connect.Request[financeifacev1.ListBookClosingsRequest],
) (*connect.Response[financeifacev1.ListBookClosingsResponse], error) {
	db := s.db.WithContext(ctx)
	limit, offset := common.NormPage(req.Msg.Limit, req.Msg.Offset)
	var total int64
	if err := db.Model(&model.FinanceBookClosing{}).Count(&total).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	var rows []model.FinanceBookClosing
	if err := db.Order("created_at DESC").Order("id DESC").Offset(offset).Limit(limit).Find(&rows).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out := make([]*financeifacev1.BookClosing, len(rows))
	for i := range rows {
		out[i] = closingToProto(&rows[i])
	}
	return connect.NewResponse(&financeifacev1.ListBookClosingsResponse{Closings: out, Total: int32(total)}), nil
}
