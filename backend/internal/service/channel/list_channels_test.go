package channel_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
)

// acceptance: RESTO-102
func TestListChannels_OutletOrderAndSwitch(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	gf := e.channel(t, "GoFood", 1900, 2000, 1000)
	e.channel(t, "GrabFood", 1900, 2000, 0)
	sf := e.channel(t, "ShopeeFood", 1600, 2000, 0)
	_, err := e.svc.UpdateChannel(e.ctx, connect.NewRequest(&posifacev1.UpdateChannelRequest{Id: sf.Id, Channel: &posifacev1.ChannelInput{
		Name: "ShopeeFood", MarkupBp: 1600, CommissionBp: 2000, AccountId: sf.AccountId, Enabled: false,
	}}))
	require.NoError(t, err)

	all, err := e.svc.ListChannels(e.ctx, connect.NewRequest(&posifacev1.ListChannelsRequest{}))
	require.NoError(t, err)
	require.Equal(t, int32(3), all.Msg.Total)
	require.Equal(t, []string{"GoFood", "GrabFood", "ShopeeFood"}, names(all.Msg.Channels))

	on, err := e.svc.ListChannels(e.ctx, connect.NewRequest(&posifacev1.ListChannelsRequest{EnabledOnly: true}))
	require.NoError(t, err)
	require.Equal(t, int32(2), on.Msg.Total, "the Kasir's picker: enabled only")

	page, err := e.svc.ListChannels(e.ctx, connect.NewRequest(&posifacev1.ListChannelsRequest{Limit: 1, Offset: 1}))
	require.NoError(t, err)
	require.Equal(t, []string{"GrabFood"}, names(page.Msg.Channels))
	require.Equal(t, int32(3), page.Msg.Total)

	// Another outlet's channels are its own: not listed, not found from here.
	wh := model.Warehouse{Code: "CB2", Name: "Cabang 2", Active: true}
	require.NoError(t, e.db.Create(&wh).Error)
	theirs := model.SalesChannel{WarehouseID: wh.ID, Name: "GoFood", Enabled: true, Active: true, RoundTo: 500}
	require.NoError(t, e.db.Create(&theirs).Error)
	all, err = e.svc.ListChannels(e.ctx, connect.NewRequest(&posifacev1.ListChannelsRequest{}))
	require.NoError(t, err)
	require.Equal(t, int32(3), all.Msg.Total)
	_, err = e.svc.DeleteChannel(e.ctx, connect.NewRequest(&posifacev1.DeleteChannelRequest{Id: theirs.ID}))
	require.Equal(t, "channel.not_found", tokenOf(err))
	require.NotEmpty(t, gf.Id)
}

func names(chs []*posifacev1.SalesChannel) []string {
	out := make([]string, len(chs))
	for i, c := range chs {
		out[i] = c.Name
	}
	return out
}
