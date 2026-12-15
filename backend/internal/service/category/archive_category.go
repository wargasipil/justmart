package category

import (
	"context"

	"connectrpc.com/connect"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// ArchiveCategory soft-deletes (active = false). It is REFUSED while the
// category still holds active products or active sub-categories, so nothing is
// left without a home: the user moves them first. Archiving an already
// archived category is a no-op.
func (s *CategoryService) ArchiveCategory(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.ArchiveCategoryRequest],
) (*connect.Response[inventoryifacev1.ArchiveCategoryResponse], error) {
	c, err := s.load(ctx, req.Msg.Id)
	if err != nil {
		return nil, err
	}
	db := s.db.WithContext(ctx)
	if c.Active {
		var products int64
		if err := db.Model(&model.Product{}).
			Where("category_id = ? AND active = ?", c.ID, true).Count(&products).Error; err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		if products > 0 {
			return nil, common.TokenError(connect.CodeFailedPrecondition, "category.has_products")
		}
		subs, err := countActiveSubs(db, c.ID)
		if err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		if subs > 0 {
			return nil, common.TokenError(connect.CodeFailedPrecondition, "category.has_subcategories")
		}
		if err := db.Model(c).Update("active", false).Error; err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		c.Active = false
	}
	out, err := s.toProto(ctx, c)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&inventoryifacev1.ArchiveCategoryResponse{Category: out}), nil
}
