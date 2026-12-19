package channel_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// acceptance: RESTO-103
func TestGetProductChannelPrices_MarkupOrOwnPrice(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	gf := e.channel(t, "GoFood", 1900, 2000, 1000)
	e.channel(t, "ShopeeFood", 1600, 2000, 0)
	item := e.menuItem(t, "NG-1", 32_000)

	r, err := e.svc.GetProductChannelPrices(e.ctx, connect.NewRequest(&posifacev1.GetProductChannelPricesRequest{ProductId: item}))
	require.NoError(t, err)
	require.Equal(t, int64(32_000), r.Msg.KasirPrice)
	require.Len(t, r.Msg.Prices, 2)
	g := r.Msg.Prices[0]
	require.Equal(t, gf.Id, g.ChannelId)
	require.Equal(t, int64(38_000), g.Price, "Kasir price +19%, to Rp 500")
	require.False(t, g.Own)
	require.Equal(t, int32(2000), g.CommissionBp)
	require.Equal(t, int64(1000), g.CommissionFee)
	require.Equal(t, int64(37_000), r.Msg.Prices[1].Price)

	_, err = e.svc.GetProductChannelPrices(e.ctx, connect.NewRequest(&posifacev1.GetProductChannelPricesRequest{ProductId: "00000000-0000-4000-8000-000000000999"}))
	require.Equal(t, "channel.product_not_found", tokenOf(err))
}
