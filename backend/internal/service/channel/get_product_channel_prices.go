package channel

import (
	"context"

	"connectrpc.com/connect"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// GetProductChannelPrices is a menu item's price on every channel of the
// outlet ("Harga per saluran"), with each channel's commission terms.
func (s *ChannelService) GetProductChannelPrices(
	ctx context.Context,
	req *connect.Request[posifacev1.GetProductChannelPricesRequest],
) (*connect.Response[posifacev1.GetProductChannelPricesResponse], error) {
	_, wh, err := s.scope(ctx)
	if err != nil {
		return nil, err
	}
	db := s.db.WithContext(ctx)
	p, err := loadMenuItem(db, req.Msg.ProductId)
	if err != nil {
		return nil, err
	}
	kasir, rows, err := pricesFor(db, wh, p)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&posifacev1.GetProductChannelPricesResponse{KasirPrice: kasir, Prices: rows}), nil
}
