package finance

import (
	"context"

	"connectrpc.com/connect"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/model"
)

// GetBooks reports Tutup buku: the last closed day (empty = nothing closed)
// and when the books were last closed or reopened.
func (s *FinanceService) GetBooks(
	ctx context.Context,
	_ *connect.Request[financeifacev1.GetBooksRequest],
) (*connect.Response[financeifacev1.GetBooksResponse], error) {
	var rows []model.FinanceBooks
	if err := s.db.WithContext(ctx).Where("id = 1").Limit(1).Find(&rows).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	resp := &financeifacev1.GetBooksResponse{}
	if len(rows) == 1 {
		resp.ClosedThrough = rows[0].ClosedThrough
		resp.ClosedAt = unix(rows[0].UpdatedAt)
	}
	return connect.NewResponse(resp), nil
}
