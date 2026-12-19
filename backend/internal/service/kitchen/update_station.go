package kitchen

import (
	"context"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// UpdateStation changes a station: its name, printer, "Layar dapur" and the
// whole set of categories routed to it.
func (s *KitchenService) UpdateStation(
	ctx context.Context,
	req *connect.Request[posifacev1.UpdateStationRequest],
) (*connect.Response[posifacev1.UpdateStationResponse], error) {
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
		st, err := findStation(tx, wh, req.Msg.Id)
		if err != nil {
			return err
		}
		if err := checkStation(tx, &in); err != nil {
			return err
		}
		if taken, err := nameTaken(tx, wh, in.name, st.ID); err != nil {
			return internal(err)
		} else if taken {
			return common.TokenError(connect.CodeAlreadyExists, "kitchen.name_taken")
		}
		if err := tx.Model(&model.KitchenStation{}).Where("id = ?", st.ID).Updates(map[string]any{
			"name": in.name, "printer_kind": in.kind, "printer_device_id": in.device, "printer_name": in.printerName,
			"printer_address": in.address, "show_on_screen": in.screen, "updated_at": time.Now(),
		}).Error; err != nil {
			return internal(err)
		}
		if err := setCategories(tx, wh, st.ID, in.categories); err != nil {
			return err
		}
		if err := tx.Where("id = ?", st.ID).First(st).Error; err != nil {
			return internal(err)
		}
		v, err := stationView(tx, st)
		out = v
		return err
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&posifacev1.UpdateStationResponse{Station: out}), nil
}
