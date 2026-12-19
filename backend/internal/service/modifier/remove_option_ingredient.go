package modifier

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/service/common"
)

// RemoveOptionIngredient takes an ingredient off an option.
func (s *ModifierService) RemoveOptionIngredient(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.RemoveOptionIngredientRequest],
) (*connect.Response[inventoryifacev1.RemoveOptionIngredientResponse], error) {
	var productID string
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		l, pid, err := loadIngredient(tx, req.Msg.Id)
		if err != nil {
			return err
		}
		productID = pid
		return tx.Delete(l).Error
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	out, err := view(ctx, s.db, productID)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&inventoryifacev1.RemoveOptionIngredientResponse{Options: out}), nil
}
