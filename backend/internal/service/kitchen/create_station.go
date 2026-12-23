package kitchen

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// CreateStation adds a station to the outlet, last in order, with the
// categories it takes over from any other station.
func (s *KitchenService) CreateStation(
	ctx context.Context,
	req *connect.Request[posifacev1.CreateStationRequest],
) (*connect.Response[posifacev1.CreateStationResponse], error) {
	_, wh, err := s.scope(ctx)
	if err != nil {
		return nil, err
	}
	in := stationInput{
		name: req.Msg.Name, kind: kindFromProto(req.Msg.PrinterKind), device: req.Msg.PrinterDeviceId,
		printerName: req.Msg.PrinterName, address: req.Msg.PrinterAddress, screen: req.Msg.ShowOnScreen,
		categories: req.Msg.CategoryIds,
	}
	var out *posifacev1.KitchenStation
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := checkStation(tx, &in); err != nil {
			return err
		}
		if taken, err := nameTaken(tx, wh, in.name, ""); err != nil {
			return internal(err)
		} else if taken {
			return errStationNameTaken(tx, wh, in.name, "")
		}
		var n int64
		if err := tx.Model(&model.KitchenStation{}).Where("warehouse_id = ? AND active = ?", wh, true).Count(&n).Error; err != nil {
			return internal(err)
		}
		if n >= maxStations {
			return kitchenErr(connect.CodeFailedPrecondition, "kitchen.too_many_stations", &posifacev1.KitchenServiceErr{
				Error: &posifacev1.KitchenServiceErr_TooManyStations{TooManyStations: &posifacev1.TooManyStationsErr{Max: maxStations}},
			})
		}
		var last struct{ N int32 }
		if err := tx.Model(&model.KitchenStation{}).Select("COALESCE(MAX(sort_order),0) AS n").
			Where("warehouse_id = ? AND active = ?", wh, true).Scan(&last).Error; err != nil {
			return internal(err)
		}
		st := model.KitchenStation{
			WarehouseID: wh, Name: in.name, SortOrder: last.N + 1, PrinterKind: in.kind,
			PrinterDeviceID: in.device, PrinterName: in.printerName, PrinterAddress: in.address,
			ShowOnScreen: in.screen, Active: true,
		}
		if err := tx.Create(&st).Error; err != nil {
			return internal(err)
		}
		// GORM leaves a false bool to the column default (true) on create.
		if !in.screen {
			if err := tx.Model(&model.KitchenStation{}).Where("id = ?", st.ID).Update("show_on_screen", false).Error; err != nil {
				return internal(err)
			}
			st.ShowOnScreen = false
		}
		if err := setCategories(tx, wh, st.ID, in.categories); err != nil {
			return err
		}
		v, err := stationView(tx, &st)
		out = v
		return err
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&posifacev1.CreateStationResponse{Station: out}), nil
}
