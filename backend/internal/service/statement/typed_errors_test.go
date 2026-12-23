package statement_test

import (
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/errs"
)

// Typed errors (docs/errors.md, card E4): Laporan and Pajak settings put each
// refusal on its field with the limit.
// acceptance: ERR-37
func TestTypedErrors_StatementRefusalsNameTheField(t *testing.T) {
	t.Parallel()
	s := newShop(t)
	set := func(st *pb.StatementSettings) error {
		_, err := s.st.SetStatementSettings(s.ctx, connect.NewRequest(&pb.SetStatementSettingsRequest{Settings: st}))
		return err
	}

	err := set(&pb.StatementSettings{PphFinalRateBp: 20_000})
	inv := errs.CommonOf(err).GetInvalidField()
	require.Equal(t, "pph_final_rate_bp", inv.GetField())
	require.Equal(t, "range", inv.GetRule())
	require.Equal(t, int64(100), inv.GetMax())

	err = set(&pb.StatementSettings{PphFinalStartMonth: "2026-13"})
	inv = errs.CommonOf(err).GetInvalidField()
	require.Equal(t, "pph_final_start_month", inv.GetField())
	require.Equal(t, "month", inv.GetRule())
	require.Equal(t, "2026-13", inv.GetValue())

	err = set(&pb.StatementSettings{PphFinalFreeTurnover: -1})
	require.Equal(t, "pph_final_free_turnover", errs.CommonOf(err).GetInvalidField().GetField())

	err = set(&pb.StatementSettings{CalkGeneral: strings.Repeat("a", 4001)})
	require.Equal(t, "statement.text_too_long", errs.Token(err))
	inv = errs.CommonOf(err).GetInvalidField()
	require.Equal(t, "calk_general", inv.GetField())
	require.Equal(t, "max_len", inv.GetRule())
	require.Equal(t, int64(4000), inv.GetMax())

	// A period longer than a year; the wrong way round; a future tax year.
	now := time.Now()
	_, err = s.st.GetFinancialStatements(s.ctx, connect.NewRequest(&pb.GetFinancialStatementsRequest{
		FromUnix: now.AddDate(-2, 0, 0).Unix(), ToUnix: now.Unix()}))
	require.Equal(t, "statement.range_too_long", errs.Token(err))
	inv = errs.CommonOf(err).GetInvalidField()
	require.Equal(t, "max_days", inv.GetRule())
	require.Equal(t, int64(366), inv.GetMax())
	_, err = s.st.GetFinancialStatements(s.ctx, connect.NewRequest(&pb.GetFinancialStatementsRequest{FromUnix: now.Unix(), ToUnix: now.Unix() - 1}))
	require.Equal(t, "statement.range_invalid", errs.Token(err))
	require.Equal(t, "period", errs.CommonOf(err).GetInvalidField().GetField())
	_, err = s.st.ListTaxPeriods(s.ctx, connect.NewRequest(&pb.ListTaxPeriodsRequest{Year: int32(now.Year() + 1)}))
	require.Equal(t, "statement.year_invalid", errs.Token(err))
	inv = errs.CommonOf(err).GetInvalidField()
	require.Equal(t, "year", inv.GetField())
	require.Equal(t, int64(now.Year()), inv.GetMax())
}
