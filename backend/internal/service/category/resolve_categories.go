package category

import (
	"context"

	"connectrpc.com/connect"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// ResolveCategories returns minimal display refs for a set of ids. Unknown ids
// are omitted; empty input returns an empty list. ARCHIVED rows resolve too —
// a product may still point at one.
func (s *CategoryService) ResolveCategories(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.ResolveCategoriesRequest],
) (*connect.Response[inventoryifacev1.ResolveCategoriesResponse], error) {
	ids := common.DedupeIDs(req.Msg.Ids)
	if len(ids) == 0 {
		return connect.NewResponse(&inventoryifacev1.ResolveCategoriesResponse{}), nil
	}
	var rows []model.Category
	if err := s.db.WithContext(ctx).
		Select("id, name, parent_id").
		Where("id IN ?", ids).
		Find(&rows).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out := make([]*inventoryifacev1.CategoryRef, 0, len(rows))
	for i := range rows {
		out = append(out, &inventoryifacev1.CategoryRef{
			Id:       rows[i].ID,
			Name:     rows[i].Name,
			ParentId: deref(rows[i].ParentID),
		})
	}
	return connect.NewResponse(&inventoryifacev1.ResolveCategoriesResponse{Categories: out}), nil
}
