package finance

import (
	"context"
	"fmt"
	"strings"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// ListFinanceCategories pages the income / expense category lists (kind,
// then name). Active only unless include_archived.
func (s *FinanceService) ListFinanceCategories(
	ctx context.Context,
	req *connect.Request[financeifacev1.ListFinanceCategoriesRequest],
) (*connect.Response[financeifacev1.ListFinanceCategoriesResponse], error) {
	db := s.db.WithContext(ctx)
	limit, offset := common.NormPage(req.Msg.Limit, req.Msg.Offset)
	kind := categoryKindToString(req.Msg.Kind)
	query := strings.TrimSpace(req.Msg.Query)
	op := common.LikeOp(db)
	base := func() *gorm.DB {
		q := db.Model(&model.FinanceCategory{})
		if kind != "" {
			q = q.Where("kind = ?", kind)
		}
		if !req.Msg.IncludeArchived {
			q = q.Where("active = ?", true)
		}
		if query != "" {
			q = q.Where(fmt.Sprintf("name %s ?", op), "%"+query+"%")
		}
		return q
	}
	var total int64
	if err := base().Count(&total).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	var rows []model.FinanceCategory
	if err := base().Order("kind").Order("LOWER(name)").Order("id").Offset(offset).Limit(limit).Find(&rows).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out := make([]*financeifacev1.FinanceCategory, len(rows))
	for i := range rows {
		out[i] = categoryToProto(&rows[i])
	}
	return connect.NewResponse(&financeifacev1.ListFinanceCategoriesResponse{Categories: out, Total: int32(total)}), nil
}
