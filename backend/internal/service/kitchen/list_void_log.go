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

// ListVoidLog is "Batal setelah ke dapur": every BATAL ticket of the outlet,
// newest first, in a time range. Visible to EVERY role (San's decision: a
// dish taken off after the kitchen had it is never hidden).
func (s *KitchenService) ListVoidLog(
	ctx context.Context,
	req *connect.Request[posifacev1.ListVoidLogRequest],
) (*connect.Response[posifacev1.ListVoidLogResponse], error) {
	_, wh, err := s.scope(ctx)
	if err != nil {
		return nil, err
	}
	limit, offset := common.NormPage(req.Msg.Limit, req.Msg.Offset)
	db := s.db.WithContext(ctx)
	filter := func(q *gorm.DB) *gorm.DB {
		q = q.Where("warehouse_id = ? AND kind = ?", wh, kit.KindVoid)
		if req.Msg.FromUnix > 0 {
			q = q.Where("created_at >= ?", time.Unix(req.Msg.FromUnix, 0))
		}
		if req.Msg.ToUnix > 0 {
			q = q.Where("created_at < ?", time.Unix(req.Msg.ToUnix, 0))
		}
		return q
	}
	var total int64
	if err := filter(db.Model(&model.KitchenTicket{})).Count(&total).Error; err != nil {
		return nil, internal(err)
	}
	var rows []model.KitchenTicket
	if err := filter(withLines(db)).Order("created_at DESC, id DESC").Limit(limit).Offset(offset).Find(&rows).Error; err != nil {
		return nil, internal(err)
	}
	tickets, err := ticketsToProto(db, rows)
	if err != nil {
		return nil, err
	}
	out := &posifacev1.ListVoidLogResponse{Tickets: tickets, Total: int32(total), ByActor: []*posifacev1.VoidByActor{}}

	// The range's summary (not the page's): its value and who cancelled most.
	var sum struct{ N int64 }
	if err := filter(db.Table("kitchen_ticket_lines AS l").Joins("JOIN kitchen_tickets ON kitchen_tickets.id = l.ticket_id")).
		Select("COALESCE(SUM(l.amount),0) AS n").Scan(&sum).Error; err != nil {
		return nil, internal(err)
	}
	out.TotalAmount = sum.N
	type who struct {
		Name string `gorm:"column:actor_name"`
		N    int32  `gorm:"column:n"`
	}
	var rows2 []who
	if err := filter(db.Model(&model.KitchenTicket{})).Select("actor_name, COUNT(*) AS n").
		Group("actor_name").Order("n DESC, actor_name").Limit(5).Scan(&rows2).Error; err != nil {
		return nil, internal(err)
	}
	for _, w := range rows2 {
		out.ByActor = append(out.ByActor, &posifacev1.VoidByActor{Name: w.Name, Count: w.N})
	}
	return connect.NewResponse(out), nil
}
