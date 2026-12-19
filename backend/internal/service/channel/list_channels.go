package channel

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// ListChannels lists the outlet's live channels in their order (the Kasir's
// picker asks for the enabled ones only).
func (s *ChannelService) ListChannels(
	ctx context.Context,
	req *connect.Request[posifacev1.ListChannelsRequest],
) (*connect.Response[posifacev1.ListChannelsResponse], error) {
	_, wh, err := s.scope(ctx)
	if err != nil {
		return nil, err
	}
	limit, offset := common.NormPage(req.Msg.Limit, req.Msg.Offset)
	db := s.db.WithContext(ctx)
	filters := func() *gorm.DB {
		q := db.Model(&model.SalesChannel{}).Where("warehouse_id = ? AND active = ?", wh, true)
		if req.Msg.EnabledOnly {
			q = q.Where("enabled = ?", true)
		}
		return q
	}
	var total int64
	if err := filters().Count(&total).Error; err != nil {
		return nil, internal(err)
	}
	var rows []model.SalesChannel
	if err := filters().Order("sort_order, name, id").Offset(offset).Limit(limit).Find(&rows).Error; err != nil {
		return nil, internal(err)
	}
	out, err := views(db, rows)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&posifacev1.ListChannelsResponse{Channels: out, Total: int32(total)}), nil
}
