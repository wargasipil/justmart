package category

import (
	"context"

	"connectrpc.com/connect"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/service/common"
)

// UnarchiveCategory brings an archived category back. A sub-category needs its
// group active (and still a group: category.parent_archived /
// category.parent_not_group), and its name must still be free among the
// active siblings (category.name_taken) — the name may have been reused while
// it was archived. Unarchiving an active category is a no-op.
func (s *CategoryService) UnarchiveCategory(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.UnarchiveCategoryRequest],
) (*connect.Response[inventoryifacev1.UnarchiveCategoryResponse], error) {
	c, err := s.load(ctx, req.Msg.Id)
	if err != nil {
		return nil, err
	}
	db := s.db.WithContext(ctx)
	if !c.Active {
		parentID := deref(c.ParentID)
		if err := assertParent(db, parentID, c.ID); err != nil {
			return nil, err
		}
		if err := assertUniqueName(db, c.Name, parentID, c.ID); err != nil {
			return nil, err
		}
		if err := db.Model(c).Update("active", true).Error; err != nil {
			if e := assertUniqueName(db, c.Name, parentID, c.ID); e != nil {
				return nil, e
			}
			return nil, common.AsConnectErr(err)
		}
		c.Active = true
	}
	out, err := s.toProto(ctx, c)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&inventoryifacev1.UnarchiveCategoryResponse{Category: out}), nil
}
