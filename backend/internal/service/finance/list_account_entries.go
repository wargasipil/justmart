package finance

import (
	"context"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// ListAccountEntries is an account's statement, newest entry first.
func (s *FinanceService) ListAccountEntries(
	ctx context.Context,
	req *connect.Request[financeifacev1.ListAccountEntriesRequest],
) (*connect.Response[financeifacev1.ListAccountEntriesResponse], error) {
	db := s.db.WithContext(ctx)
	if _, err := loadAccount(db, req.Msg.AccountId); err != nil {
		return nil, err
	}
	limit, offset := common.NormPage(req.Msg.Limit, req.Msg.Offset)
	var kinds []string
	for _, k := range req.Msg.Kinds {
		if name := kindToString(k); name != "" {
			kinds = append(kinds, name)
		}
	}
	base := func() *gorm.DB {
		q := db.Model(&model.FinancialAccountEntry{}).Where("account_id = ?", req.Msg.AccountId)
		if len(kinds) > 0 {
			q = q.Where("kind IN ?", kinds)
		}
		if req.Msg.FromUnix > 0 {
			q = q.Where("occurred_at >= ?", time.Unix(req.Msg.FromUnix, 0))
		}
		if req.Msg.ToUnix > 0 {
			q = q.Where("occurred_at < ?", time.Unix(req.Msg.ToUnix, 0))
		}
		return q
	}
	var total int64
	if err := base().Count(&total).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	var rows []model.FinancialAccountEntry
	if err := base().Order("seq DESC").Offset(offset).Limit(limit).Find(&rows).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	docs, err := entryDocsFor(db, rows)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out := make([]*financeifacev1.AccountEntry, len(rows))
	for i := range rows {
		out[i] = entryToProto(&rows[i], docs)
	}
	return connect.NewResponse(&financeifacev1.ListAccountEntriesResponse{Entries: out, Total: int32(total)}), nil
}
