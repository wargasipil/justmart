package channel

import (
	"strings"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
)

// The sales channels' typed errors (docs/errors.md, card E5): the token stays
// the Connect message; the detail is ChannelServiceErr or a shared CommonErr.
// Field names follow the token catalog (name, markup, commission, fee,
// round_to, account, price); markup and commission limits are in percent, the
// unit the screen asks for.

func errChannelNameTaken(tx *gorm.DB, wh, name, except string) *connect.Error {
	var ch model.SalesChannel
	q := tx.Select("id", "name").Where("warehouse_id = ? AND active = ? AND lower(name) = ?", wh, true, strings.ToLower(name))
	if except != "" {
		q = q.Where("id <> ?", except)
	}
	_ = q.Limit(1).Find(&ch).Error
	return errs.Taken("channel.name_taken", "channel", "name", name, ch.ID, ch.Name)
}
