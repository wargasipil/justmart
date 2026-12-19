package channel

import (
	"context"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// DeleteChannel archives a channel (past sales keep it) and drops its menu
// prices. An ojol order still being taken on it keeps it until it is paid or
// its channel is changed.
func (s *ChannelService) DeleteChannel(
	ctx context.Context,
	req *connect.Request[posifacev1.DeleteChannelRequest],
) (*connect.Response[posifacev1.DeleteChannelResponse], error) {
	_, wh, err := s.scope(ctx)
	if err != nil {
		return nil, err
	}
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		ch, err := findChannel(tx, wh, req.Msg.Id)
		if err != nil {
			return err
		}
		if err := tx.Where("channel_id = ?", ch.ID).Delete(&model.SalesChannelPrice{}).Error; err != nil {
			return internal(err)
		}
		return tx.Model(&model.SalesChannel{}).Where("id = ?", ch.ID).
			Updates(map[string]any{"active": false, "enabled": false, "updated_at": time.Now()}).Error
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&posifacev1.DeleteChannelResponse{}), nil
}
