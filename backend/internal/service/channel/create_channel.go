package channel

import (
	"context"
	"github.com/justmart/backend/internal/errs"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// CreateChannel adds a channel to the outlet, last in order. Its money goes
// to the account named, or to a new e-wallet account "Dompet <name>".
func (s *ChannelService) CreateChannel(
	ctx context.Context,
	req *connect.Request[posifacev1.CreateChannelRequest],
) (*connect.Response[posifacev1.CreateChannelResponse], error) {
	caller, wh, err := s.scope(ctx)
	if err != nil {
		return nil, err
	}
	in, err := checkInput(req.Msg.Channel)
	if err != nil {
		return nil, err
	}
	var out *posifacev1.SalesChannel
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if taken, err := nameTaken(tx, wh, in.name, ""); err != nil {
			return internal(err)
		} else if taken {
			return errChannelNameTaken(tx, wh, in.name, "")
		}
		var n int64
		if err := tx.Model(&model.SalesChannel{}).Where("warehouse_id = ? AND active = ?", wh, true).Count(&n).Error; err != nil {
			return internal(err)
		}
		if n >= maxChannels {
			return errs.New(connect.CodeFailedPrecondition, "channel.too_many", &posifacev1.ChannelServiceErr{
				Error: &posifacev1.ChannelServiceErr_TooMany{TooMany: &posifacev1.TooManyChannelsErr{Max: maxChannels}},
			})
		}
		acc, err := resolveAccount(tx, caller, in)
		if err != nil {
			return err
		}
		var last struct{ N int32 }
		if err := tx.Model(&model.SalesChannel{}).Select("COALESCE(MAX(sort_order),0) AS n").
			Where("warehouse_id = ?", wh).Scan(&last).Error; err != nil {
			return internal(err)
		}
		now := time.Now()
		ch := model.SalesChannel{
			WarehouseID: wh, Name: in.name, SortOrder: last.N + 1, MarkupBP: in.markupBP, RoundTo: in.roundTo,
			CommissionBP: in.commissionBP, CommissionFee: in.fee, AccountID: &acc, Enabled: in.enabled,
			Active: true, CreatedAt: now, UpdatedAt: now,
		}
		if err := tx.Create(&ch).Error; err != nil {
			return internal(err)
		}
		// GORM leaves a false bool to the column default (true) on create.
		if !in.enabled {
			if err := tx.Model(&model.SalesChannel{}).Where("id = ?", ch.ID).Update("enabled", false).Error; err != nil {
				return internal(err)
			}
			ch.Enabled = false
		}
		v, err := view(tx, &ch)
		out = v
		return err
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&posifacev1.CreateChannelResponse{Channel: out}), nil
}
