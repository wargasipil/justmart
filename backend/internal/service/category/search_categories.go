package category

import (
	"context"
	"strings"

	"connectrpc.com/connect"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// SearchCategories backs a picker: top matches, ACTIVE rows only (a product
// cannot be put in an archived category).
func (s *CategoryService) SearchCategories(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.SearchCategoriesRequest],
) (*connect.Response[inventoryifacev1.SearchCategoriesResponse], error) {
	query := strings.TrimSpace(req.Msg.Query)
	limit := int(req.Msg.Limit)
	if limit <= 0 || limit > 50 {
		limit = 20
	}
	q := s.db.WithContext(ctx).Model(&model.Category{}).Where("active = ?", true)
	if query != "" {
		q = q.Where("name "+common.LikeOp(q)+" ?", "%"+query+"%")
	}
	var rows []model.Category
	if err := q.Order("name, id").Limit(limit).Find(&rows).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out, err := s.toProtos(ctx, rows)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&inventoryifacev1.SearchCategoriesResponse{Categories: out}), nil
}
