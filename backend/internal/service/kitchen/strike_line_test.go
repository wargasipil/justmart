package kitchen_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/service/common"
)

// acceptance: RESTO-92
func TestStrikeLine_TapADishToStrikeIt(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	nasi := e.dish(t, "Nasi Goreng", "")
	mie := e.dish(t, "Mie Goreng", "")
	e.send(t, e.ctx, line{nasi, 2}, line{mie, 1})
	tk := e.open(t)[0]
	// The kitchen role works the screen.
	_, kctx := e.user(t, common.RoleKitchen, "Dapur")
	r, err := e.svc.StrikeLine(kctx, connect.NewRequest(&posifacev1.StrikeLineRequest{LineId: tk.Lines[0].Id, Struck: true}))
	require.NoError(t, err)
	require.True(t, r.Msg.Ticket.Lines[0].Struck)
	require.False(t, r.Msg.Ticket.Lines[1].Struck)
	require.Equal(t, posifacev1.TicketStatus_TICKET_STATUS_OPEN, r.Msg.Ticket.Status) // still open until Selesai
	// Tap again: back.
	r, err = e.svc.StrikeLine(kctx, connect.NewRequest(&posifacev1.StrikeLineRequest{LineId: tk.Lines[0].Id, Struck: false}))
	require.NoError(t, err)
	require.False(t, r.Msg.Ticket.Lines[0].Struck)

	_, err = e.svc.StrikeLine(kctx, connect.NewRequest(&posifacev1.StrikeLineRequest{LineId: "00000000-0000-0000-0000-00000000beef", Struck: true}))
	require.Equal(t, "kitchen.ticket_not_found", tokenOf(err))
}
