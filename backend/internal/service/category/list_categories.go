package category

import (
	"context"

	"connectrpc.com/connect"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// ListCategories pages the categories in name order. The tree page asks for
// one big page and folds it into groups client-side; the set is small.
func (s *CategoryService) ListCategories(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.ListCategoriesRequest],
) (*connect.Response[inventoryifacev1.ListCategoriesResponse], error) {
	limit, offset := common.NormPage(req.Msg.Limit, req.Msg.Offset)
	apply := categoryFilters(req.Msg.IncludeInactive, req.Msg.OnlyArchived, req.Msg.Query)
	var total int64
	if err := apply(s.db.WithContext(ctx).Model(&model.Category{})).Count(&total).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	var rows []model.Category
	// `name, id`: the tiebreaker keeps paging stable when two sub-categories
	// under different groups share a name.
	if err := apply(s.db.WithContext(ctx).Model(&model.Category{})).
		Order("name, id").Offset(offset).Limit(limit).Find(&rows).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out, err := s.toProtos(ctx, rows)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&inventoryifacev1.ListCategoriesResponse{
		Categories: out,
		Total:      int32(total),
	}), nil
}
