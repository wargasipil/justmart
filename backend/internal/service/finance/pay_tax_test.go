package finance_test

import (
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/service/statement"
)

// Paying PPh Final posts a TAX_PAYMENT entry and a payment row for the month;
// more than is owed for the month, a month not started, no amount or a date in
// the closed period are refused.
// acceptance: RPT-10
func TestPayTax_PostsAnEntryUpToWhatIsOwed(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	kas := e.cash(t, "Kas", 1_000_000)
	month := time.Now().Format("2006-01")
	_, err := statement.NewService(e.db).SetStatementSettings(e.ctx, connect.NewRequest(&pb.SetStatementSettingsRequest{
		Settings: &pb.StatementSettings{PphFinalEnabled: true, PphFinalStartMonth: month}}))
	require.NoError(t, err)
	seedCompletedSale(t, e.db, e.ownerID, e.defaultWarehouse(t), 2_000_000) // 0.5% = 10_000

	resp, err := e.svc.PayTax(e.ctx, connect.NewRequest(&pb.PayTaxRequest{Period: month, AccountId: kas.Id,
		Amount: 6_000, Ntpn: " 1234567890123456 "}))
	require.NoError(t, err)
	require.Equal(t, month, resp.Msg.Payment.Period)
	require.Equal(t, "1234567890123456", resp.Msg.Payment.Ntpn)
	require.Equal(t, pb.EntryKind_ENTRY_KIND_TAX_PAYMENT, resp.Msg.Entry.Kind)
	require.Equal(t, int64(-6_000), resp.Msg.Entry.Amount)
	require.Equal(t, resp.Msg.Payment.Id, resp.Msg.Entry.TaxPaymentId)
	require.Equal(t, int64(994_000), e.get(t, kas.Id).Balance)
	e.requireBalanced(t, kas.Id)

	_, err = e.svc.PayTax(e.ctx, connect.NewRequest(&pb.PayTaxRequest{Period: month, AccountId: kas.Id, Amount: 4_001}))
	requireToken(t, err, connect.CodeFailedPrecondition, "finance.tax_overpaid")
	_, err = e.svc.PayTax(e.ctx, connect.NewRequest(&pb.PayTaxRequest{Period: month, AccountId: kas.Id, Amount: 4_000}))
	require.NoError(t, err)

	next := time.Now().AddDate(0, 1, 0).Format("2006-01")
	_, err = e.svc.PayTax(e.ctx, connect.NewRequest(&pb.PayTaxRequest{Period: next, AccountId: kas.Id, Amount: 1}))
	requireToken(t, err, connect.CodeInvalidArgument, "statement.month_invalid")
	_, err = e.svc.PayTax(e.ctx, connect.NewRequest(&pb.PayTaxRequest{Period: month, AccountId: kas.Id}))
	requireToken(t, err, connect.CodeInvalidArgument, "finance.amount_invalid")
	e.closeThrough(t, 1)
	_, err = e.svc.PayTax(e.ctx, connect.NewRequest(&pb.PayTaxRequest{Period: month, AccountId: kas.Id, Amount: 1, PaidOn: daysAgo(2)}))
	requireToken(t, err, connect.CodeFailedPrecondition, "finance.period_closed")
}
