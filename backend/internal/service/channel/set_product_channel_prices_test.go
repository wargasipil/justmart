package channel_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// acceptance: RESTO-103
func TestSetProductChannelPrices_OwnPriceAndBack(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	gf := e.channel(t, "GoFood", 1900, 2000, 1000)
	gr := e.channel(t, "GrabFood", 1900, 2000, 0)
	item := e.menuItem(t, "NG-1", 32_000)

	set := func(in ...*posifacev1.ChannelPriceInput) (*posifacev1.SetProductChannelPricesResponse, error) {
		r, err := e.svc.SetProductChannelPrices(e.ctx, connect.NewRequest(&posifacev1.SetProductChannelPricesRequest{ProductId: item, Prices: in}))
		if err != nil {
			return nil, err
		}
		return r.Msg, nil
	}
	r, err := set(&posifacev1.ChannelPriceInput{ChannelId: gf.Id, Price: 39_500})
	require.NoError(t, err)
	require.Equal(t, int64(39_500), r.Prices[0].Price)
	require.True(t, r.Prices[0].Own)
	require.Equal(t, int64(38_000), r.Prices[0].MarkupPrice, "what the markup alone makes it")
	require.False(t, r.Prices[1].Own, "a channel not named is left alone")

	// A second save updates in place; 0 follows the markup again.
	r, err = set(&posifacev1.ChannelPriceInput{ChannelId: gf.Id, Price: 40_000}, &posifacev1.ChannelPriceInput{ChannelId: gr.Id, Price: 36_000})
	require.NoError(t, err)
	require.Equal(t, int64(40_000), r.Prices[0].Price)
	require.Equal(t, int64(36_000), r.Prices[1].Price)
	r, err = set(&posifacev1.ChannelPriceInput{ChannelId: gf.Id, Price: 0})
	require.NoError(t, err)
	require.False(t, r.Prices[0].Own)
	require.Equal(t, int64(38_000), r.Prices[0].Price)
	require.True(t, r.Prices[1].Own)

	list, err := e.svc.ListChannels(e.ctx, connect.NewRequest(&posifacev1.ListChannelsRequest{}))
	require.NoError(t, err)
	require.Equal(t, int32(0), list.Msg.Channels[0].OwnPrices)
	require.Equal(t, int32(1), list.Msg.Channels[1].OwnPrices)

	_, err = set(&posifacev1.ChannelPriceInput{ChannelId: gf.Id, Price: -1})
	require.Equal(t, "channel.price_invalid", tokenOf(err))
	_, err = set(&posifacev1.ChannelPriceInput{ChannelId: "00000000-0000-4000-8000-000000000999", Price: 1000})
	require.Equal(t, "channel.not_found", tokenOf(err))
}
