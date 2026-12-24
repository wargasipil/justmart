package finance_test

import (
	"context"
	"fmt"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	authifacev1 "github.com/justmart/backend/gen/auth_iface/v1"
	pb "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/events"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/finance"
	"github.com/justmart/backend/internal/service/servicetest"
)

// "Oleh" on the Mutasi (card HS1): who moved the money, the filter by person
// and its choices.

func (e *env) person(t *testing.T, email, name, role string) (string, context.Context) {
	t.Helper()
	u := model.User{Email: email, Name: name, PasswordHash: "x", Role: role, Active: true}
	require.NoError(t, e.db.Create(&u).Error)
	return u.ID, servicetest.CtxAs(context.Background(), role, u.ID)
}

// acceptance: FIN-51
func TestOleh_HandEntriesKeepWhoRecordedThem(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	kas := e.cash(t, "Kas toko", 500_000)
	bca := e.bank(t, "BCA", 0)
	// Hand entries always stored who recorded them (the opening entry above
	// is one, as were those written before the update).

	_, err := e.svc.RecordExpense(e.ctx, connect.NewRequest(&pb.RecordExpenseRequest{AccountId: kas.Id, Amount: 22_000, CategoryId: e.expenseCat(t), Note: "beli galon"}))
	require.NoError(t, err)
	_, err = e.svc.TransferFunds(e.ctx, connect.NewRequest(&pb.TransferFundsRequest{FromAccountId: kas.Id, ToAccountId: bca.Id, Amount: 100_000}))
	require.NoError(t, err)
	var owner model.User
	require.NoError(t, e.db.Where("id = ?", e.ownerID).First(&owner).Error)
	for _, x := range e.statement(t, kas.Id) {
		require.Equal(t, e.ownerID, x.ActorId, x.Kind.String())
		require.Equal(t, owner.Name, x.ActorName, x.Kind.String())
		require.Equal(t, authifacev1.Role_ROLE_OWNER, x.ActorRole)
	}
}

// acceptance: FIN-52
func TestOleh_AutomaticEntriesFromBeforeTheUpdateHaveNone(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	reg := e.registry()
	kas := e.cash(t, "Kas", 0)
	wh := e.defaultWarehouse(t)
	saleID := seedCompletedSale(t, e.db, e.ownerID, wh, 18_500)
	// An event written by v2.0 carries no actor_id.
	id := enqueue(t, e.db, events.TopicSaleCompleted, events.SaleCompleted{
		SaleID: saleID, WarehouseID: wh, PaymentSource: "CASH", AccountID: kas.Id, Amount: 18_500, OccurredAt: time.Now().Unix()})
	_, err := reg.Apply(context.Background(), e.db, finance.SubscriberName, id)
	require.NoError(t, err)
	sale := e.entries(t, kas.Id)[0]
	require.Equal(t, pb.EntryKind_ENTRY_KIND_SALE, sale.Kind)
	require.Empty(t, sale.ActorId)
	require.Empty(t, sale.ActorName, "the screen shows —")
	require.Equal(t, authifacev1.Role_ROLE_UNSPECIFIED, sale.ActorRole)
}

// acceptance: FIN-53
func TestOleh_FilterByPersonAndItsChoices(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	reg := e.registry()
	kas := e.cash(t, "Kas", 0)
	wh := e.defaultWarehouse(t)
	dewiID, _ := e.person(t, "dewi@oleh.test", "Dewi", "CASHIER")
	rinaID, _ := e.person(t, "rina@oleh.test", "Rina", "CASHIER")
	for i, who := range []string{dewiID, rinaID, dewiID, ""} {
		no := fmt.Sprintf("INV-OLEH-%d", i)
		now := time.Now()
		sl := model.Sale{SaleNo: &no, CashierUserID: e.ownerID, Total: 1000, Status: "COMPLETED", WarehouseID: &wh, CompletedAt: &now}
		require.NoError(t, e.db.Create(&sl).Error)
		saleID := sl.ID
		id := enqueue(t, e.db, events.TopicSaleCompleted, events.SaleCompleted{
			SaleID: saleID, WarehouseID: wh, PaymentSource: "CASH", AccountID: kas.Id, Amount: int64(1000 * (i + 1)),
			OccurredAt: time.Now().Unix(), ActorID: who})
		_, err := reg.Apply(context.Background(), e.db, finance.SubscriberName, id)
		require.NoError(t, err)
	}
	list := func(actor string) *pb.ListAccountEntriesResponse {
		resp, err := e.svc.ListAccountEntries(e.ctx, connect.NewRequest(&pb.ListAccountEntriesRequest{AccountId: kas.Id, ActorId: actor, Limit: 100}))
		require.NoError(t, err)
		return resp.Msg
	}
	dewi := list(dewiID)
	require.EqualValues(t, 2, dewi.Total)
	for _, x := range dewi.Entries {
		require.Equal(t, "Dewi", x.ActorName)
	}
	require.EqualValues(t, 1, list(rinaID).Total)
	require.EqualValues(t, 5, list("").Total, "everyone: 4 sales + the opening entry")

	resp, err := e.svc.ListAccountActors(e.ctx, connect.NewRequest(&pb.ListAccountActorsRequest{AccountId: kas.Id}))
	require.NoError(t, err)
	var names []string
	for _, a := range resp.Msg.Actors {
		names = append(names, a.Name)
	}
	var owner model.User
	require.NoError(t, e.db.Where("id = ?", e.ownerID).First(&owner).Error)
	require.ElementsMatch(t, []string{"Dewi", "Rina", owner.Name}, names)
}
