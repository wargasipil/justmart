package finance

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// ListReconciliations pages one account's reconcile history, newest first:
// what the statement or count said, what the books said at that moment, the
// difference and whether it was booked.
func (s *FinanceService) ListReconciliations(
	ctx context.Context,
	req *connect.Request[financeifacev1.ListReconciliationsRequest],
) (*connect.Response[financeifacev1.ListReconciliationsResponse], error) {
	db := s.db.WithContext(ctx)
	if _, err := loadAccount(db, req.Msg.AccountId); err != nil {
		return nil, err
	}
	limit, offset := common.NormPage(req.Msg.Limit, req.Msg.Offset)
	base := func() *gorm.DB {
		return db.Model(&model.FinancialAccountReconciliation{}).Where("account_id = ?", req.Msg.AccountId)
	}
	var total int64
	if err := base().Count(&total).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	var rows []model.FinancialAccountReconciliation
	if err := base().Order("created_at DESC").Order("id DESC").Offset(offset).Limit(limit).Find(&rows).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out := make([]*financeifacev1.Reconciliation, len(rows))
	for i := range rows {
		out[i] = reconciliationToProto(&rows[i])
	}
	return connect.NewResponse(&financeifacev1.ListReconciliationsResponse{Reconciliations: out, Total: int32(total)}), nil
}
