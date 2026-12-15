package statement_test

import (
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"

	"github.com/justmart/backend/internal/service/statement"
)

// Straight-line monthly depreciation: (cost - residual) / life per month, the
// last month takes the rounding so the schedule adds up exactly; the month of
// purchase counts and its charge falls at the month's end; depreciation stops
// at disposal and never goes below the residual value.
// acceptance: RPT-8
func TestDepreciation_StraightLineSchedule(t *testing.T) {
	t.Parallel()
	buy := time.Date(2026, 3, 20, 0, 0, 0, 0, time.Local)
	d := statement.Depreciation{Cost: 1_000_000, Residual: 100_000, Life: 7, Purchase: buy}
	require.Equal(t, int64(128_571), d.Monthly())
	require.Equal(t, int64(900_000-128_571*6), d.Charge(6))
	var sum int64
	for k := 0; k < 7; k++ {
		sum += d.Charge(k)
	}
	require.Equal(t, int64(900_000), sum)

	march31 := time.Date(2026, 3, 31, 0, 0, 0, 0, time.Local)
	april1 := time.Date(2026, 4, 1, 0, 0, 0, 0, time.Local)
	require.Zero(t, d.AccumulatedAt(march31), "March's charge falls at the end of March")
	require.Equal(t, int64(128_571), d.AccumulatedAt(april1))
	require.Equal(t, int64(128_571), d.ExpenseIn(time.Date(2026, 3, 1, 0, 0, 0, 0, time.Local), april1))
	require.Equal(t, int64(900_000), d.AccumulatedAt(time.Date(2030, 1, 1, 0, 0, 0, 0, time.Local)))
	require.Equal(t, int64(100_000), d.BookValueAt(time.Date(2030, 1, 1, 0, 0, 0, 0, time.Local)), "never below residual")
	require.Zero(t, d.BookValueAt(buy), "not on the books before it was bought")

	sold := d
	sold.Disposed = time.Date(2026, 5, 10, 0, 0, 0, 0, time.Local)
	require.Equal(t, int64(2*128_571), sold.AccumulatedAt(time.Date(2027, 1, 1, 0, 0, 0, 0, time.Local)),
		"March and April only: May's charge falls after the disposal")
	require.False(t, sold.InUseAt(time.Date(2026, 6, 1, 0, 0, 0, 0, time.Local)))
}

// Fixed assets on the statements: bought from an account (cash -, aset +),
// paid by the owner (modal +), depreciated month by month (Beban penyusutan,
// akumulasi penyusutan) and disposed of for money (gain or loss against the
// book value). The balance sheet balances at every step.
// acceptance: RPT-3
func TestStatements_FixedAssetsBalance(t *testing.T) {
	t.Parallel()
	s := newShop(t)
	kas := s.cash(t, "Kas", 20_000_000)
	now := time.Now()
	first := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.Local)
	start := first.AddDate(0, -3, 0)
	bought := start.AddDate(0, 0, 4).Format("2006-01-02")

	etalase, err := s.fin.CreateFixedAsset(s.ctx, connect.NewRequest(&pb.CreateFixedAssetRequest{Name: "Etalase",
		Category: "Peralatan", PurchaseDate: bought, Cost: 12_000_000, UsefulLifeMonths: 24, AccountId: kas}))
	require.NoError(t, err)
	laptop, err := s.fin.CreateFixedAsset(s.ctx, connect.NewRequest(&pb.CreateFixedAssetRequest{Name: "Laptop",
		Category: "Peralatan", PurchaseDate: bought, Cost: 6_000_000, UsefulLifeMonths: 12, ResidualValue: 600_000}))
	require.NoError(t, err)
	require.Equal(t, int64(500_000), etalase.Msg.Asset.MonthlyDepreciation)
	require.Equal(t, int64(450_000), laptop.Msg.Asset.MonthlyDepreciation)

	// The month of purchase: one charge each.
	r := s.statements(t, start, start.AddDate(0, 1, 0))
	requireBalanced(t, r)
	require.Equal(t, int64(950_000), r.Income.Depreciation)
	require.Equal(t, int64(18_000_000), r.Balance.FixedAssetsCost)
	require.Equal(t, int64(950_000), r.Balance.AccumulatedDepreciation)
	require.Equal(t, int64(6_000_000), r.Balance.Capital, "the laptop was the owner's money (Kas opened later)")

	// Dispose of the laptop at the start of this month for 4_000_000.
	_, err = s.fin.DisposeFixedAsset(s.ctx, connect.NewRequest(&pb.DisposeFixedAssetRequest{Id: laptop.Msg.Asset.Id,
		DisposedDate: first.Format("2006-01-02"), DisposalAmount: 4_000_000, AccountId: kas}))
	require.NoError(t, err)
	r = s.statements(t, first, midnight(now).AddDate(0, 0, 1))
	requireBalanced(t, r)
	// book value at disposal: 6_000_000 - 3 × 450_000 = 4_650_000 -> a loss of 650_000.
	require.Equal(t, int64(-650_000), r.Income.AssetDisposalGain)
	require.Equal(t, int64(12_000_000), r.Balance.FixedAssetsCost)
	require.Equal(t, int64(4_000_000), r.CashFlow.FixedAssetsSold)

	whole := s.statements(t, start, midnight(now).AddDate(0, 0, 1))
	requireBalanced(t, whole)
	require.Equal(t, int64(12_000_000), whole.CashFlow.FixedAssetsBought)
}
