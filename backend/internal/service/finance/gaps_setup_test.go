package finance_test

import (
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/model"
)

// Fixtures for the F6a additions (categories, income/expense, Tutup buku).

// seededCategory resolves a category the migration seeds, by list and name
// (never by a pasted id).
func (e *env) seededCategory(t *testing.T, kind, name string) string {
	t.Helper()
	var c model.FinanceCategory
	require.NoError(t, e.db.Where("kind = ? AND name = ?", kind, name).First(&c).Error)
	return c.ID
}

func (e *env) expenseCat(t *testing.T) string { return e.seededCategory(t, "EXPENSE", "Listrik & air") }
func (e *env) incomeCat(t *testing.T) string  { return e.seededCategory(t, "INCOME", "Lain-lain") }

func (e *env) expense(t *testing.T, accountID string, amount int64) *pb.AccountEntry {
	t.Helper()
	resp, err := e.svc.RecordExpense(e.ctx, connect.NewRequest(&pb.RecordExpenseRequest{
		AccountId: accountID, Amount: amount, CategoryId: e.expenseCat(t), Note: "PLN",
	}))
	require.NoError(t, err)
	return resp.Msg.Entry
}

// closeThrough closes the books through the local day n days ago.
func (e *env) closeThrough(t *testing.T, n int) string {
	t.Helper()
	day := time.Unix(daysAgo(n), 0).Format("2006-01-02")
	_, err := e.svc.CloseBooks(e.ctx, connect.NewRequest(&pb.CloseBooksRequest{ClosedThrough: day}))
	require.NoError(t, err)
	return day
}
