package channel_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
)

// acceptance: RESTO-102
func TestCreateChannel_NewWalletAndRules(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	gf := e.channel(t, "GoFood", 1900, 2000, 1000)
	require.Equal(t, "GoFood", gf.Name)
	require.True(t, gf.Enabled)
	require.Equal(t, int64(500), gf.RoundTo, "rounds to Rp 500 unless set")
	require.Equal(t, "Dompet GoFood", gf.AccountName)
	var acc model.FinancialAccount
	require.NoError(t, e.db.Where("id = ?", gf.AccountId).First(&acc).Error)
	require.Equal(t, "EWALLET", acc.Type)
	require.Equal(t, int64(0), acc.Balance)

	// A second "Dompet GoFood" gets a free name.
	other := e.account(t, "Dompet ShopeeFood")
	sf, err := e.svc.CreateChannel(e.ctx, connect.NewRequest(&posifacev1.CreateChannelRequest{Channel: &posifacev1.ChannelInput{
		Name: "ShopeeFood", MarkupBp: 1600, CommissionBp: 2000, AccountId: other, RoundTo: 1000,
	}}))
	require.NoError(t, err)
	require.Equal(t, other, sf.Msg.Channel.AccountId, "an existing account")
	require.False(t, sf.Msg.Channel.Enabled, "switched off when asked")
	require.Equal(t, int64(1000), sf.Msg.Channel.RoundTo)

	bad := func(in *posifacev1.ChannelInput) string {
		_, err := e.svc.CreateChannel(e.ctx, connect.NewRequest(&posifacev1.CreateChannelRequest{Channel: in}))
		return tokenOf(err)
	}
	require.Equal(t, "channel.name_required", bad(&posifacev1.ChannelInput{Name: " ", NewAccount: true}))
	require.Equal(t, "channel.name_taken", bad(&posifacev1.ChannelInput{Name: "gofood", NewAccount: true}))
	require.Equal(t, "channel.markup_invalid", bad(&posifacev1.ChannelInput{Name: "X", MarkupBp: 20001, NewAccount: true}))
	require.Equal(t, "channel.commission_invalid", bad(&posifacev1.ChannelInput{Name: "X", CommissionBp: 10001, NewAccount: true}))
	require.Equal(t, "channel.fee_invalid", bad(&posifacev1.ChannelInput{Name: "X", CommissionFee: -1, NewAccount: true}))
	require.Equal(t, "channel.round_invalid", bad(&posifacev1.ChannelInput{Name: "X", RoundTo: 250, NewAccount: true}))
	require.Equal(t, "channel.account_required", bad(&posifacev1.ChannelInput{Name: "X"}))
	require.Equal(t, "channel.account_not_found", bad(&posifacev1.ChannelInput{Name: "X", AccountId: "00000000-0000-4000-8000-000000000999"}))
}
