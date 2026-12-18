package recipe

import (
	"context"
	"time"

	"connectrpc.com/connect"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
)

// SetSoldOut marks an item "Habis" (AddItem then refuses it with
// sale.product_sold_out) or available again.
func (s *RecipeService) SetSoldOut(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.SetSoldOutRequest],
) (*connect.Response[inventoryifacev1.SetSoldOutResponse], error) {
	db := s.db.WithContext(ctx)
	p, err := loadItem(db, req.Msg.ProductId)
	if err != nil {
		return nil, err
	}
	if err := db.Model(p).Update("sold_out", req.Msg.SoldOut).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	p.SoldOut = req.Msg.SoldOut
	return connect.NewResponse(&inventoryifacev1.SetSoldOutResponse{Availability: availabilityOf(p, time.Now())}), nil
}
