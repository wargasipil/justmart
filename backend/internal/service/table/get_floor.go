package table

import (
	"context"

	"connectrpc.com/connect"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// GetFloor is the Meja screen's read: every live area of the outlet, every
// live table area by area with its occupancy, the "open too long" minutes and
// how many take-away / ojol orders wait unpaid (sent, no table).
func (s *TableService) GetFloor(
	ctx context.Context,
	_ *connect.Request[posifacev1.GetFloorRequest],
) (*connect.Response[posifacev1.GetFloorResponse], error) {
	_, wh, err := s.scope(ctx)
	if err != nil {
		return nil, err
	}
	db := s.db.WithContext(ctx)
	var areas []model.TableArea
	if err := db.Where("warehouse_id = ? AND active = ?", wh, true).Order("sort_order, created_at, id").Find(&areas).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	var tables []model.DiningTable
	if err := db.Where("warehouse_id = ? AND active = ?", wh, true).Find(&tables).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	sortTables(tables)
	occ, names, err := occupancy(db, wh)
	if err != nil {
		return nil, err
	}
	res := &posifacev1.GetFloorResponse{}
	count := map[string]int32{}
	byArea := map[string][]*posifacev1.DiningTable{}
	for i := range tables {
		t := &tables[i]
		count[t.AreaID]++
		byArea[t.AreaID] = append(byArea[t.AreaID], tableToProto(t, occ[t.ID], names))
	}
	for _, a := range areas {
		res.Areas = append(res.Areas, &posifacev1.TableArea{Id: a.ID, Name: a.Name, SortOrder: a.SortOrder, TableCount: count[a.ID]})
		res.Tables = append(res.Tables, byArea[a.ID]...)
	}
	if res.OpenTooLongMinutes, err = common.TableTooLongMin(ctx, db); err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	type kindCount struct {
		OrderType string `gorm:"column:order_type"`
		N         int32  `gorm:"column:n"`
	}
	var kinds []kindCount
	if err := db.Model(&model.Sale{}).Select("order_type, COUNT(*) AS n").
		Where("warehouse_id = ? AND status = ? AND sent_at IS NOT NULL AND table_id IS NULL", wh, common.SaleStatusDraft).
		Group("order_type").Scan(&kinds).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	for _, k := range kinds {
		switch k.OrderType {
		case "TAKEAWAY":
			res.TakeawayOpen = k.N
		case "OJOL":
			res.OjolOpen = k.N
		}
	}
	return connect.NewResponse(res), nil
}
