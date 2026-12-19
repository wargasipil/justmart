package shift

import (
	"context"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// ListShifts is the shift history (managers): the active warehouse's shifts,
// or every warehouse's (all_warehouses, the owner's bell), newest first.
// Rows carry the stored figures, the sale count and, for an open shift, its
// live expected cash.
func (s *ShiftService) ListShifts(
	ctx context.Context,
	req *connect.Request[posifacev1.ListShiftsRequest],
) (*connect.Response[posifacev1.ListShiftsResponse], error) {
	_, wh, err := s.callerWarehouse(ctx)
	if err != nil {
		return nil, err
	}
	limit, offset := common.NormPage(req.Msg.Limit, req.Msg.Offset)
	tx := s.db.WithContext(ctx)
	filter := func(q *gorm.DB) *gorm.DB {
		if !req.Msg.AllWarehouses {
			q = q.Where("warehouse_id = ?", wh)
		}
		switch req.Msg.Status {
		case posifacev1.ShiftStatus_SHIFT_STATUS_OPEN:
			q = q.Where("status = ?", common.ShiftStatusOpen)
		case posifacev1.ShiftStatus_SHIFT_STATUS_CLOSED:
			q = q.Where("status = ?", common.ShiftStatusClosed)
		}
		if req.Msg.DrawerId != "" {
			q = q.Where("drawer_id = ?", req.Msg.DrawerId)
		}
		if req.Msg.ClosedFrom > 0 {
			q = q.Where("closed_at >= ?", time.Unix(req.Msg.ClosedFrom, 0))
		}
		if req.Msg.ClosedTo > 0 {
			q = q.Where("closed_at < ?", time.Unix(req.Msg.ClosedTo, 0))
		}
		return q
	}
	var total int64
	if err := filter(tx.Model(&model.CashShift{})).Count(&total).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	var shifts []model.CashShift
	if err := filter(tx).Order("opened_at DESC, id DESC").Offset(offset).Limit(limit).Find(&shifts).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out, err := baseProto(tx, shifts)
	if err != nil {
		return nil, err
	}
	if len(shifts) > 0 {
		ids := make([]string, 0, len(shifts))
		for _, sh := range shifts {
			ids = append(ids, sh.ID)
		}
		var counts []struct {
			ShiftID string
			N       int32
		}
		if err := tx.Model(&model.Sale{}).Select("shift_id, COUNT(*) AS n").
			Where("shift_id IN ?", ids).Group("shift_id").Scan(&counts).Error; err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		n := map[string]int32{}
		for _, c := range counts {
			n[c.ShiftID] = c.N
		}
		for i := range shifts {
			out[i].SaleCount = n[shifts[i].ID]
			if shifts[i].Status == common.ShiftStatusOpen {
				sm, err := shiftSums(tx, shifts[i].ID)
				if err != nil {
					return nil, connect.NewError(connect.CodeInternal, err)
				}
				out[i].ExpectedCash = sm.expected(shifts[i].OpeningCash)
			}
		}
	}
	return connect.NewResponse(&posifacev1.ListShiftsResponse{Shifts: out, Total: int32(total)}), nil
}
