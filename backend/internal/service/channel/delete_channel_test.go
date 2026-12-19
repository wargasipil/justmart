package channel_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
)

// acceptance: RESTO-102
func TestDeleteChannel_ArchivesAndDropsPrices(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	gf := e.channel(t, "GoFood", 1900, 2000, 1000)
	item := e.menuItem(t, "NG-1", 32_000)
	_, err := e.svc.SetProductChannelPrices(e.ctx, connect.NewRequest(&posifacev1.SetProductChannelPricesRequest{
		ProductId: item, Prices: []*posifacev1.ChannelPriceInput{{ChannelId: gf.Id, Price: 39_000}},
	}))
	require.NoError(t, err)

	_, err = e.svc.DeleteChannel(e.ctx, connect.NewRequest(&posifacev1.DeleteChannelRequest{Id: gf.Id}))
	require.NoError(t, err)
	var row model.SalesChannel
	require.NoError(t, e.db.Where("id = ?", gf.Id).First(&row).Error)
	require.False(t, row.Active, "archived, not deleted: past sales keep it")
	var n int64
	require.NoError(t, e.db.Model(&model.SalesChannelPrice{}).Where("channel_id = ?", gf.Id).Count(&n).Error)
	require.Zero(t, n)

	list, err := e.svc.ListChannels(e.ctx, connect.NewRequest(&posifacev1.ListChannelsRequest{}))
	require.NoError(t, err)
	require.Zero(t, list.Msg.Total)
	// The name is free again.
	e.channel(t, "GoFood", 0, 0, 0)

	_, err = e.svc.DeleteChannel(e.ctx, connect.NewRequest(&posifacev1.DeleteChannelRequest{Id: gf.Id}))
	require.Equal(t, "channel.not_found", tokenOf(err))
}
