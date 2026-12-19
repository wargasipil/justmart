package modifier

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// MoveOptionGroup swaps a group with its neighbour above (up) or below. At
// the top / bottom it is a no-op. The order is renumbered 1..n first, so rows
// that share a sort_order still move.
func (s *ModifierService) MoveOptionGroup(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.MoveOptionGroupRequest],
) (*connect.Response[inventoryifacev1.MoveOptionGroupResponse], error) {
	var productID string
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		g, err := loadGroup(tx, req.Msg.Id)
		if err != nil {
			return err
		}
		productID = g.ProductID
		var groups []model.MenuOptionGroup
		if err := tx.Where("product_id = ?", g.ProductID).Order("sort_order, created_at, id").Find(&groups).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		at := -1
		for i := range groups {
			if groups[i].ID == g.ID {
				at = i
			}
		}
		to := at + 1
		if req.Msg.Up {
			to = at - 1
		}
		if at < 0 || to < 0 || to >= len(groups) {
			return nil
		}
		groups[at], groups[to] = groups[to], groups[at]
		for i := range groups {
			if err := tx.Model(&groups[i]).Update("sort_order", int32(i+1)).Error; err != nil {
				return connect.NewError(connect.CodeInternal, err)
			}
		}
		return nil
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	out, err := view(ctx, s.db, productID)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&inventoryifacev1.MoveOptionGroupResponse{Options: out}), nil
}
