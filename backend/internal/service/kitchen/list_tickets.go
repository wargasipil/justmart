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

// ListTickets is the kitchen screen: the outlet's tickets on a screen, open
// ones oldest first (one card each, oldest left), done ones latest first
// ("Selesai tadi"); one station or all. With today's count and the average
// minutes from send to Selesai, and the open count per station (the chips).
func (s *KitchenService) ListTickets(
	ctx context.Context,
	req *connect.Request[posifacev1.ListTicketsRequest],
) (*connect.Response[posifacev1.ListTicketsResponse], error) {
	_, wh, err := s.scope(ctx)
	if err != nil {
		return nil, err
	}
	limit, offset := common.NormPage(req.Msg.Limit, req.Msg.Offset)
	status := kit.StatusOpen
	if req.Msg.Status == posifacev1.TicketStatus_TICKET_STATUS_DONE {
		status = kit.StatusDone
	}
	db := s.db.WithContext(ctx)
	filter := func(q *gorm.DB) *gorm.DB {
		q = q.Where("warehouse_id = ? AND on_screen = ? AND status = ?", wh, true, status)
		if req.Msg.StationId != "" {
			q = q.Where("station_id = ?", req.Msg.StationId)
		}
		return q
	}
	var total int64
	if err := filter(db.Model(&model.KitchenTicket{})).Count(&total).Error; err != nil {
		return nil, internal(err)
	}
	order := "created_at, id"
	if status == kit.StatusDone {
		order = "done_at DESC, id DESC"
	}
	var rows []model.KitchenTicket
	if err := filter(withLines(db)).Order(order).Limit(limit).Offset(offset).Find(&rows).Error; err != nil {
		return nil, internal(err)
	}
	tickets, err := ticketsToProto(db, rows)
	if err != nil {
		return nil, err
	}
	out := &posifacev1.ListTicketsResponse{Tickets: tickets, Total: int32(total), OpenByStation: map[string]int32{}}

	// The header: today's order tickets and the average minutes to Selesai.
	now := time.Now()
	midnight := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.Local)
	var today []model.KitchenTicket
	if err := db.Select("created_at, done_at, status").
		Where("warehouse_id = ? AND on_screen = ? AND kind = ? AND created_at >= ?", wh, true, kit.KindOrder, midnight).
		Find(&today).Error; err != nil {
		return nil, internal(err)
	}
	var sum time.Duration
	var done int
	for _, t := range today {
		if t.DoneAt != nil {
			sum += t.DoneAt.Sub(t.CreatedAt)
			done++
		}
	}
	out.TicketsToday = int32(len(today))
	if done > 0 {
		out.AvgMinutesToday = int32((sum / time.Duration(done)).Round(time.Minute) / time.Minute)
	}
	type cnt struct {
		StationID *string `gorm:"column:station_id"`
		N         int32   `gorm:"column:n"`
	}
	var counts []cnt
	if err := db.Model(&model.KitchenTicket{}).Select("station_id, COUNT(*) AS n").
		Where("warehouse_id = ? AND on_screen = ? AND status = ?", wh, true, kit.StatusOpen).
		Group("station_id").Scan(&counts).Error; err != nil {
		return nil, internal(err)
	}
	for _, c := range counts {
		out.OpenByStation[common.Deref(c.StationID)] = c.N
	}
	return connect.NewResponse(out), nil
}
