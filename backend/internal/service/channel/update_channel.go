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

// UpdateChannel changes a channel's settings (and its on/off switch). Sales
// already paid keep what they were paid at; an ojol order still being taken
// keeps its prices until its next change.
func (s *ChannelService) UpdateChannel(
	ctx context.Context,
	req *connect.Request[posifacev1.UpdateChannelRequest],
) (*connect.Response[posifacev1.UpdateChannelResponse], error) {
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
		ch, err := findChannel(tx, wh, req.Msg.Id)
		if err != nil {
			return err
		}
		if taken, err := nameTaken(tx, wh, in.name, ch.ID); err != nil {
			return internal(err)
		} else if taken {
			return common.TokenError(connect.CodeAlreadyExists, "channel.name_taken")
		}
		acc := common.Deref(ch.AccountID)
		if in.newAccount || in.accountID != acc {
			if acc, err = resolveAccount(tx, caller, in); err != nil {
				return err
			}
		}
		if err := tx.Model(&model.SalesChannel{}).Where("id = ?", ch.ID).Updates(map[string]any{
			"name": in.name, "markup_bp": in.markupBP, "round_to": in.roundTo, "commission_bp": in.commissionBP,
			"commission_fee": in.fee, "account_id": acc, "enabled": in.enabled, "updated_at": time.Now(),
		}).Error; err != nil {
			return internal(err)
		}
		if err := tx.Where("id = ?", ch.ID).First(ch).Error; err != nil {
			return internal(err)
		}
		v, err := view(tx, ch)
		out = v
		return err
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&posifacev1.UpdateChannelResponse{Channel: out}), nil
}
