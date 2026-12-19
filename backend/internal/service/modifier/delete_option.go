package modifier

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/service/common"
)

// DeleteOption removes an option and its ingredients. Sale lines keep the
// name and price they were rung up with.
func (s *ModifierService) DeleteOption(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.DeleteOptionRequest],
) (*connect.Response[inventoryifacev1.DeleteOptionResponse], error) {
	var productID string
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		o, g, err := loadOption(tx, req.Msg.Id)
		if err != nil {
			return err
		}
		productID = g.ProductID
		return deleteOptions(tx, []string{o.ID})
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	out, err := view(ctx, s.db, productID)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&inventoryifacev1.DeleteOptionResponse{Options: out}), nil
}
