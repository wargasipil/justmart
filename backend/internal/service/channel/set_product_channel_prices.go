package channel

import (
	"context"
	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// maxPrice bounds a typed-in channel price (Rp 100 million a portion).
const maxPrice = 100_000_000

// SetProductChannelPrices sets a menu item's own price per channel ("Ubah
// harga"; per base unit, 0 = follow the channel's markup again). Channels not
// named are left as they are.
func (s *ChannelService) SetProductChannelPrices(
	ctx context.Context,
	req *connect.Request[posifacev1.SetProductChannelPricesRequest],
) (*connect.Response[posifacev1.SetProductChannelPricesResponse], error) {
	_, wh, err := s.scope(ctx)
	if err != nil {
		return nil, err
	}
	for _, in := range req.Msg.Prices {
		if in.Price < 0 || in.Price > maxPrice {
			return nil, errs.Invalid("channel.price_invalid", &errorifacev1.InvalidFieldErr{Field: "price", Rule: "range", Min: 0, Max: maxPrice})
		}
	}
	var kasir int64
	var rows []*posifacev1.ProductChannelPrice
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		p, err := loadMenuItem(tx, req.Msg.ProductId)
		if err != nil {
			return err
		}
		now := time.Now()
		for _, in := range req.Msg.Prices {
			ch, err := findChannel(tx, wh, in.ChannelId)
			if err != nil {
				return err
			}
			if in.Price == 0 {
				if err := tx.Where("channel_id = ? AND product_id = ?", ch.ID, p.ID).Delete(&model.SalesChannelPrice{}).Error; err != nil {
					return internal(err)
				}
				continue
			}
			row := model.SalesChannelPrice{ChannelID: ch.ID, ProductID: p.ID, Price: in.Price, UpdatedAt: now}
			if err := tx.Clauses(clause.OnConflict{
				Columns:   []clause.Column{{Name: "channel_id"}, {Name: "product_id"}},
				DoUpdates: clause.AssignmentColumns([]string{"price", "updated_at"}),
			}).Create(&row).Error; err != nil {
				return internal(err)
			}
		}
		kasir, rows, err = pricesFor(tx, wh, p)
		return err
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&posifacev1.SetProductChannelPricesResponse{KasirPrice: kasir, Prices: rows}), nil
}
