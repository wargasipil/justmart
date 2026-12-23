package kitchen

import (
	"context"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	kit "github.com/justmart/backend/internal/kitchen"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// DeleteStation archives a station; its categories and dishes go back to the
// outlet's first station. Not while the kitchen screen still shows one of its
// tickets (kitchen.station_busy): finish them first.
func (s *KitchenService) DeleteStation(
	ctx context.Context,
	req *connect.Request[posifacev1.DeleteStationRequest],
) (*connect.Response[posifacev1.DeleteStationResponse], error) {
	_, wh, err := s.scope(ctx)
	if err != nil {
		return nil, err
	}
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		st, err := findStation(tx, wh, req.Msg.Id)
		if err != nil {
			return err
		}
		var open int64
		if err := tx.Model(&model.KitchenTicket{}).Where("station_id = ? AND status = ? AND on_screen = ?", st.ID, kit.StatusOpen, true).
			Count(&open).Error; err != nil {
			return internal(err)
		}
		if open > 0 {
			return kitchenErr(connect.CodeFailedPrecondition, "kitchen.station_busy", &posifacev1.KitchenServiceErr{
				Error: &posifacev1.KitchenServiceErr_StationBusy{StationBusy: &posifacev1.StationBusyErr{StationId: st.ID, StationName: st.Name, OpenTickets: int32(open)}},
			})
		}
		if err := tx.Where("station_id = ?", st.ID).Delete(&model.KitchenStationCategory{}).Error; err != nil {
			return internal(err)
		}
		if err := tx.Where("station_id = ?", st.ID).Delete(&model.KitchenStationProduct{}).Error; err != nil {
			return internal(err)
		}
		return tx.Model(&model.KitchenStation{}).Where("id = ?", st.ID).
			Updates(map[string]any{"active": false, "updated_at": time.Now()}).Error
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&posifacev1.DeleteStationResponse{}), nil
}
