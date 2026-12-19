package modifier

import (
	"context"
	"strings"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// CopyOptions copies every group of one dish (options, prices, defaults and
// ingredients; not the sold-out marks) onto another, after the target's own
// groups. A group whose name the target already has is skipped, so a second
// copy adds nothing.
func (s *ModifierService) CopyOptions(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.CopyOptionsRequest],
) (*connect.Response[inventoryifacev1.CopyOptionsResponse], error) {
	var targetID string
	var copied int32
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		from, err := loadDish(tx, req.Msg.FromProductId)
		if err != nil {
			return err
		}
		to, err := loadDish(tx, req.Msg.ToProductId)
		if err != nil {
			return err
		}
		if from.ID == to.ID {
			return common.TokenError(connect.CodeInvalidArgument, TokenSelf)
		}
		targetID = to.ID
		var groups []model.MenuOptionGroup
		if err := tx.Where("product_id = ?", from.ID).Order("sort_order, created_at, id").Find(&groups).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if len(groups) == 0 {
			return common.TokenError(connect.CodeFailedPrecondition, TokenSourceEmpty)
		}
		var have []string
		if err := tx.Model(&model.MenuOptionGroup{}).Where("product_id = ?", to.ID).Pluck("name", &have).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		taken := map[string]bool{}
		for _, n := range have {
			taken[strings.ToLower(n)] = true
		}
		next, err := nextSort(tx, &model.MenuOptionGroup{}, "product_id = ?", to.ID)
		if err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		for _, g := range groups {
			if taken[strings.ToLower(g.Name)] {
				continue
			}
			ng := model.MenuOptionGroup{ProductID: to.ID, Name: g.Name, Required: g.Required, MaxSelect: g.MaxSelect, SortOrder: next}
			next++
			if err := tx.Create(&ng).Error; err != nil {
				return connect.NewError(connect.CodeInternal, err)
			}
			copied++
			var opts []model.MenuOption
			if err := tx.Where("group_id = ?", g.ID).Order("sort_order, created_at, id").Find(&opts).Error; err != nil {
				return connect.NewError(connect.CodeInternal, err)
			}
			for _, o := range opts {
				no := model.MenuOption{GroupID: ng.ID, Name: o.Name, PriceDelta: o.PriceDelta, IsDefault: o.IsDefault, SortOrder: o.SortOrder}
				if err := tx.Create(&no).Error; err != nil {
					return connect.NewError(connect.CodeInternal, err)
				}
				var lines []model.MenuOptionIngredient
				if err := tx.Where("option_id = ?", o.ID).Order("sort_order, id").Find(&lines).Error; err != nil {
					return connect.NewError(connect.CodeInternal, err)
				}
				for _, l := range lines {
					if l.ComponentProductID == to.ID {
						continue // never the dish itself
					}
					nl := model.MenuOptionIngredient{OptionID: no.ID, ComponentProductID: l.ComponentProductID, QtyBase: l.QtyBase, SortOrder: l.SortOrder}
					if err := tx.Create(&nl).Error; err != nil {
						return connect.NewError(connect.CodeInternal, err)
					}
				}
			}
		}
		return nil
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	out, err := view(ctx, s.db, targetID)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&inventoryifacev1.CopyOptionsResponse{Options: out, Copied: copied}), nil
}
