package modifier

import (
	"context"

	"connectrpc.com/connect"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/service/common"
)

// SetOptionSoldOut marks an option "Habis" (AddItem then refuses it with
// sale.option_sold_out and the Kasir strikes it through) or available again.
func (s *ModifierService) SetOptionSoldOut(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.SetOptionSoldOutRequest],
) (*connect.Response[inventoryifacev1.SetOptionSoldOutResponse], error) {
	db := s.db.WithContext(ctx)
	o, g, err := loadOption(db, req.Msg.Id)
	if err != nil {
		return nil, err
	}
	if err := db.Model(o).Update("sold_out", req.Msg.SoldOut).Error; err != nil {
		return nil, common.AsConnectErr(connect.NewError(connect.CodeInternal, err))
	}
	out, err := view(ctx, s.db, g.ProductID)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&inventoryifacev1.SetOptionSoldOutResponse{Options: out}), nil
}
