package finance_test

import (
	"context"
	"sort"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/finance"
	"github.com/justmart/backend/internal/service/servicetest"
)

// Shared fixtures. Engine-agnostic: the same files run on SQLite
// (`make test-unit`) and Postgres (`make test-unit-postgres`).

type env struct {
	svc     *finance.FinanceService
	db      *gorm.DB
	ctx     context.Context
	ownerID string
}

func newEnv(t *testing.T) *env {
	t.Helper()
	db, cfg := servicetest.New(t)
	owner := servicetest.EnsureOwner(t, db, cfg)
	return &env{
		svc:     finance.NewFinanceService(db),
		db:      db,
		ctx:     servicetest.OwnerCtx(context.Background(), owner),
		ownerID: owner,
	}
}

// requireToken asserts a connect error with code + stable token (the contract
// frontend serverErrors.ts relies on).
func requireToken(t *testing.T, err error, code connect.Code, token string) {
	t.Helper()
	require.Error(t, err)
	var ce *connect.Error
	require.ErrorAs(t, err, &ce)
	require.Equal(t, code, ce.Code())
	require.Equal(t, token, ce.Message())
}

func (e *env) cash(t *testing.T, name string, opening int64) *pb.FinancialAccount {
	t.Helper()
	return e.create(t, &pb.CreateAccountRequest{Type: pb.AccountType_ACCOUNT_TYPE_CASH, Name: name, OpeningBalance: opening})
}

func (e *env) bank(t *testing.T, name string, opening int64) *pb.FinancialAccount {
	t.Helper()
	return e.create(t, &pb.CreateAccountRequest{
		Type: pb.AccountType_ACCOUNT_TYPE_BANK, Name: name, Provider: "BCA", AccountNumber: "123-" + name,
		OpeningBalance: opening,
	})
}

func (e *env) create(t *testing.T, req *pb.CreateAccountRequest) *pb.FinancialAccount {
	t.Helper()
	resp, err := e.svc.CreateAccount(e.ctx, connect.NewRequest(req))
	require.NoError(t, err)
	return resp.Msg.Account
}

func (e *env) get(t *testing.T, id string) *pb.FinancialAccount {
	t.Helper()
	resp, err := e.svc.GetAccount(e.ctx, connect.NewRequest(&pb.GetAccountRequest{Id: id}))
	require.NoError(t, err)
	return resp.Msg.Account
}

// entries is the account's statement in POSTING order (newest seq first), so
// a test can read "the entry just posted" as es[0] whatever date it carries.
// The RPC itself lists by date; requireBalanced reads it that way.
func (e *env) entries(t *testing.T, accountID string) []*pb.AccountEntry {
	t.Helper()
	es := e.statement(t, accountID)
	sort.SliceStable(es, func(i, j int) bool { return es[i].Seq > es[j].Seq })
	return es
}

// statement is ListAccountEntries as the screens get it: newest by date.
func (e *env) statement(t *testing.T, accountID string) []*pb.AccountEntry {
	t.Helper()
	resp, err := e.svc.ListAccountEntries(e.ctx, connect.NewRequest(&pb.ListAccountEntriesRequest{AccountId: accountID, Limit: 1000}))
	require.NoError(t, err)
	return resp.Msg.Entries
}

// requireBalanced pins the ledger invariant: an account's stored balance is
// the sum of its entries, and the statement's top row (newest by date)
// carries it as its running balance.
func (e *env) requireBalanced(t *testing.T, accountID string) {
	t.Helper()
	var sum int64
	require.NoError(t, e.db.Model(&model.FinancialAccountEntry{}).Where("account_id = ?", accountID).
		Select("COALESCE(SUM(amount), 0)").Scan(&sum).Error)
	acc := e.get(t, accountID)
	require.Equal(t, sum, acc.Balance, "balance = sum of entries")
	if es := e.statement(t, accountID); len(es) > 0 {
		require.Equal(t, acc.Balance, es[0].BalanceAfter, "newest balance_after = balance")
	}
}

func (e *env) defaultWarehouse(t *testing.T) string {
	t.Helper()
	var wh model.Warehouse
	require.NoError(t, e.db.Where("is_default").First(&wh).Error)
	return wh.ID
}

// daysAgo is local midnight n days before today, as unix seconds (a test date
// that means "now" is computed, never a literal).
func daysAgo(n int) int64 {
	now := time.Now()
	return time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.Local).AddDate(0, 0, -n).Unix()
}
