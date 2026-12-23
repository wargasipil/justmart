package kitchen

import (
	"context"
	"github.com/justmart/backend/internal/errs"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// SetProductStation routes one dish of the outlet elsewhere than its
// category ("" = follow the category again). Set on the menu item's page.
func (s *KitchenService) SetProductStation(
	ctx context.Context,
	req *connect.Request[posifacev1.SetProductStationRequest],
) (*connect.Response[posifacev1.SetProductStationResponse], error) {
	_, wh, err := s.scope(ctx)
	if err != nil {
		return nil, err
	}
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var n int64
		if err := tx.Model(&model.Product{}).Where("id = ?", req.Msg.ProductId).Count(&n).Error; err != nil {
			return internal(err)
		}
		if n == 0 {
			return errs.NotFound("kitchen.product_not_found", "product", req.Msg.ProductId, "")
		}
		if req.Msg.StationId != "" {
			if _, err := findStation(tx, wh, req.Msg.StationId); err != nil {
				return err
			}
		}
		if err := tx.Where("warehouse_id = ? AND product_id = ?", wh, req.Msg.ProductId).Delete(&model.KitchenStationProduct{}).Error; err != nil {
			return internal(err)
		}
		if req.Msg.StationId == "" {
			return nil
		}
		return tx.Create(&model.KitchenStationProduct{WarehouseID: wh, ProductID: req.Msg.ProductId, StationID: req.Msg.StationId}).Error
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&posifacev1.SetProductStationResponse{}), nil
}
