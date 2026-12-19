package kitchen

import (
	"context"

	"connectrpc.com/connect"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	kit "github.com/justmart/backend/internal/kitchen"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// GetKitchenSetup: the outlet's stations (with their categories and open
// tickets), the dishes routed elsewhere than their category, and the kitchen
// settings.
func (s *KitchenService) GetKitchenSetup(
	ctx context.Context,
	req *connect.Request[posifacev1.GetKitchenSetupRequest],
) (*connect.Response[posifacev1.GetKitchenSetupResponse], error) {
	_, wh, err := s.scope(ctx)
	if err != nil {
		return nil, err
	}
	db := s.db.WithContext(ctx)
	sts, err := kit.Stations(db, wh)
	if err != nil {
		return nil, internal(err)
	}
	views, err := stationsView(db, wh, sts)
	if err != nil {
		return nil, err
	}
	settings, err := common.GetKitchenSettings(ctx, db)
	if err != nil {
		return nil, internal(err)
	}
	type ov struct {
		ProductID string `gorm:"column:product_id"`
		Name      string `gorm:"column:name"`
		StationID string `gorm:"column:station_id"`
	}
	var rows []ov
	if err := db.Model(&model.KitchenStationProduct{}).
		Select("kitchen_station_products.product_id, p.name, kitchen_station_products.station_id").
		Joins("JOIN products p ON p.id = kitchen_station_products.product_id").
		Where("kitchen_station_products.warehouse_id = ?", wh).Order("p.name").Scan(&rows).Error; err != nil {
		return nil, internal(err)
	}
	out := &posifacev1.GetKitchenSetupResponse{Stations: views, Settings: settingsToProto(settings), Overrides: []*posifacev1.StationOverride{}}
	for _, r := range rows {
		out.Overrides = append(out.Overrides, &posifacev1.StationOverride{ProductId: r.ProductID, ProductName: r.Name, StationId: r.StationID})
	}
	return connect.NewResponse(out), nil
}
