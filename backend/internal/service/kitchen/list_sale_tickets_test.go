package kitchen_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// acceptance: RESTO-89
func TestListSaleTickets_ChangingAFiredDishCancelsAndResends(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	nasi := e.dish(t, "Nasi Goreng", "")
	grp := model.MenuOptionGroup{ProductID: nasi, Name: "Level", Required: true, MaxSelect: 1}
	require.NoError(t, e.db.Create(&grp).Error)
	l1 := model.MenuOption{GroupID: grp.ID, Name: "Level 1", IsDefault: true}
	l3 := model.MenuOption{GroupID: grp.ID, Name: "Level 3", SortOrder: 1}
	require.NoError(t, e.db.Create(&l1).Error)
	require.NoError(t, e.db.Create(&l3).Error)

	sale := e.send(t, e.ctx, line{nasi, 1})
	ts := e.saleTickets(t, sale.Id).Tickets
	require.Equal(t, []string{"Level 1"}, ts[0].Lines[0].Options)

	// Level 1 -> Level 3 after the kitchen had it: BATAL (with Level 1),
	// and the changed dish goes out with the next send.
	_, err := e.sales.SetItemOptions(e.ctx, connect.NewRequest(&posifacev1.SetItemOptionsRequest{
		SaleId: sale.Id, ItemId: sale.Items[0].Id, OptionIds: []string{l3.ID}, Note: "tanpa bawang", Reason: "salah level",
	}))
	require.NoError(t, err)
	_, err = e.sales.SendSale(e.ctx, connect.NewRequest(&posifacev1.SendSaleRequest{SaleId: sale.Id}))
	require.NoError(t, err)
	r := e.saleTickets(t, sale.Id)
	require.Len(t, r.Tickets, 3)
	batal, again := r.Tickets[1], r.Tickets[2]
	require.Equal(t, posifacev1.TicketKind_TICKET_KIND_VOID, batal.Kind)
	require.Equal(t, []string{"Level 1"}, batal.Lines[0].Options)
	require.Equal(t, "salah level", batal.Reason)
	require.Equal(t, posifacev1.TicketKind_TICKET_KIND_ORDER, again.Kind)
	require.Equal(t, int32(2), again.Round)
	require.Equal(t, []string{"Level 3"}, again.Lines[0].Options)
	require.Equal(t, "tanpa bawang", again.Lines[0].Note)
	require.Equal(t, posifacev1.KitchenStatus_KITCHEN_STATUS_IN_KITCHEN, r.Status)

	_, err = e.svc.ListSaleTickets(e.ctx, connect.NewRequest(&posifacev1.ListSaleTicketsRequest{SaleId: "00000000-0000-0000-0000-00000000beef"}))
	require.Equal(t, "sale.not_found", tokenOf(err))
	_ = common.RoleWaiter
}
