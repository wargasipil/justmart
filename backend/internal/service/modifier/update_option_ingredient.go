package modifier

import (
	"context"
	"errors"
	"github.com/justmart/backend/internal/errs"
	"strings"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// loadIngredient finds an option's ingredient line and the dish it belongs to.
func loadIngredient(tx *gorm.DB, id string) (*model.MenuOptionIngredient, string, error) {
	var l model.MenuOptionIngredient
	if err := tx.Where("id = ?", strings.TrimSpace(id)).First(&l).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, "", errs.NotFound(TokenIngredientNotFound, "option_ingredient", strings.TrimSpace(id), "")
		}
		return nil, "", connect.NewError(connect.CodeInternal, err)
	}
	_, g, err := loadOption(tx, l.OptionID)
	if err != nil {
		return nil, "", err
	}
	return &l, g.ProductID, nil
}

// UpdateOptionIngredient changes how much of an ingredient an option takes.
func (s *ModifierService) UpdateOptionIngredient(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.UpdateOptionIngredientRequest],
) (*connect.Response[inventoryifacev1.UpdateOptionIngredientResponse], error) {
	if req.Msg.QtyBase <= 0 || req.Msg.QtyBase > MaxQtyBase {
		return nil, errQty()
	}
	var productID string
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		l, pid, err := loadIngredient(tx, req.Msg.Id)
		if err != nil {
			return err
		}
		productID = pid
		return tx.Model(l).Update("qty_base", req.Msg.QtyBase).Error
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	out, err := view(ctx, s.db, productID)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&inventoryifacev1.UpdateOptionIngredientResponse{Options: out}), nil
}
