package channel_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// acceptance: RESTO-102
func TestUpdateChannel_ChangesTermsAndSwitch(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	gf := e.channel(t, "GoFood", 1900, 2000, 1000)
	wallet := e.account(t, "OVO Merchant")

	r, err := e.svc.UpdateChannel(e.ctx, connect.NewRequest(&posifacev1.UpdateChannelRequest{Id: gf.Id, Channel: &posifacev1.ChannelInput{
		Name: "GoFood", MarkupBp: 2000, CommissionBp: 2500, CommissionFee: 0, AccountId: wallet, Enabled: false, RoundTo: 1000,
	}}))
	require.NoError(t, err)
	ch := r.Msg.Channel
	require.Equal(t, int32(2000), ch.MarkupBp)
	require.Equal(t, int32(2500), ch.CommissionBp)
	require.Equal(t, int64(0), ch.CommissionFee)
	require.Equal(t, wallet, ch.AccountId)
	require.Equal(t, "OVO Merchant", ch.AccountName)
	require.False(t, ch.Enabled)

	// Keeping the same account needs no account in the request's new_account.
	r, err = e.svc.UpdateChannel(e.ctx, connect.NewRequest(&posifacev1.UpdateChannelRequest{Id: gf.Id, Channel: &posifacev1.ChannelInput{
		Name: "GoFood Mart", AccountId: wallet, Enabled: true,
	}}))
	require.NoError(t, err)
	require.Equal(t, "GoFood Mart", r.Msg.Channel.Name)
	require.True(t, r.Msg.Channel.Enabled)

	e.channel(t, "GrabFood", 0, 2000, 0)
	_, err = e.svc.UpdateChannel(e.ctx, connect.NewRequest(&posifacev1.UpdateChannelRequest{Id: gf.Id, Channel: &posifacev1.ChannelInput{Name: "grabfood", AccountId: wallet}}))
	require.Equal(t, "channel.name_taken", tokenOf(err))
	_, err = e.svc.UpdateChannel(e.ctx, connect.NewRequest(&posifacev1.UpdateChannelRequest{Id: "00000000-0000-4000-8000-000000000999", Channel: &posifacev1.ChannelInput{Name: "Y", AccountId: wallet}}))
	require.Equal(t, "channel.not_found", tokenOf(err))
}
