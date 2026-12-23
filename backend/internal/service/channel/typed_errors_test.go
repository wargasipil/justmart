package channel_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/errs"
)

// Typed errors (docs/errors.md, card E5): a channel refusal names the taken
// channel or carries the field's limits, in the unit the screen asks for
// (percent, not basis points).
// acceptance: ERR-42
func TestTypedErrors_ChannelRefusalsCarryData(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	gofood := e.channel(t, "GoFood", 2000, 2000, 0)

	_, err := e.svc.CreateChannel(e.ctx, connect.NewRequest(&posifacev1.CreateChannelRequest{Channel: &posifacev1.ChannelInput{
		Name: "gofood", NewAccount: true,
	}}))
	require.Equal(t, connect.CodeAlreadyExists, connect.CodeOf(err))
	require.Equal(t, "channel.name_taken", errs.Token(err))
	tk := errs.CommonOf(err).GetTaken()
	require.Equal(t, gofood.Id, tk.GetOtherId())
	require.Equal(t, "GoFood", tk.GetOtherName())

	_, err = e.svc.CreateChannel(e.ctx, connect.NewRequest(&posifacev1.CreateChannelRequest{Channel: &posifacev1.ChannelInput{
		Name: "Grab", MarkupBp: 30000, NewAccount: true,
	}}))
	require.Equal(t, "channel.markup_invalid", errs.Token(err))
	f := errs.CommonOf(err).GetInvalidField()
	require.Equal(t, "markup", f.GetField())
	require.Equal(t, "range", f.GetRule())
	require.EqualValues(t, 200, f.GetMax())

	_, err = e.svc.CreateChannel(e.ctx, connect.NewRequest(&posifacev1.CreateChannelRequest{Channel: &posifacev1.ChannelInput{
		Name: "Grab", RoundTo: 7, NewAccount: true,
	}}))
	require.Equal(t, "channel.round_invalid", errs.Token(err))
	f = errs.CommonOf(err).GetInvalidField()
	require.Equal(t, "round_to", f.GetField())
	require.Equal(t, []string{"1", "100", "500", "1000"}, f.GetAllowed())

	_, err = e.svc.CreateChannel(e.ctx, connect.NewRequest(&posifacev1.CreateChannelRequest{Channel: &posifacev1.ChannelInput{Name: "Grab"}}))
	require.Equal(t, "channel.account_required", errs.Token(err))
	require.Equal(t, "account", errs.CommonOf(err).GetInvalidField().GetField())
}
