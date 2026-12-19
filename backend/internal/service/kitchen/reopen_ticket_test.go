package kitchen_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// acceptance: RESTO-92
func TestReopenTicket_SelesaiTadiGoesBack(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	nasi := e.dish(t, "Nasi Goreng", "")
	sale := e.send(t, e.ctx, line{nasi, 1})
	tk := e.open(t)[0]
	e.finish(t, tk.Id)
	require.Empty(t, e.open(t))
	r, err := e.svc.ReopenTicket(e.ctx, connect.NewRequest(&posifacev1.ReopenTicketRequest{Id: tk.Id}))
	require.NoError(t, err)
	require.Equal(t, posifacev1.TicketStatus_TICKET_STATUS_OPEN, r.Msg.Ticket.Status)
	require.Zero(t, r.Msg.Ticket.DoneAt)
	require.Len(t, e.open(t), 1)
	require.Equal(t, posifacev1.KitchenStatus_KITCHEN_STATUS_IN_KITCHEN, e.saleTickets(t, sale.Id).Status)
}
