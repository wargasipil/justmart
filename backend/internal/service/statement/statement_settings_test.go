package statement_test

import (
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	pb "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/service/servicetest"
)

// Settings: the Owner writes the tax rule and the statement texts; bad values
// are refused; switching the tax on with no start month starts this month.
// acceptance: RPT-17
func TestStatementSettings_SetAndRead(t *testing.T) {
	t.Parallel()
	s := newShop(t)
	got, err := s.st.GetStatementSettings(s.ctx, connect.NewRequest(&pb.GetStatementSettingsRequest{}))
	require.NoError(t, err)
	require.False(t, got.Msg.Settings.PphFinalEnabled)
	require.Equal(t, int32(50), got.Msg.Settings.PphFinalRateBp)

	set, err := s.st.SetStatementSettings(s.ctx, connect.NewRequest(&pb.SetStatementSettingsRequest{Settings: &pb.StatementSettings{
		PphFinalEnabled: true, PphFinalFreeTurnover: 500_000_000, Npwp: " 01.234 ", SignerName: "Bu Sari",
		SignerTitle: "Pemilik", CalkGeneral: "Toko Sehat berdiri 2020."}}))
	require.NoError(t, err)
	st := set.Msg.Settings
	require.True(t, st.PphFinalEnabled)
	require.Equal(t, time.Now().Format("2006-01"), st.PphFinalStartMonth)
	require.Equal(t, int64(500_000_000), st.PphFinalFreeTurnover)
	require.Equal(t, "01.234", st.Npwp)
	require.Equal(t, "Toko Sehat berdiri 2020.", st.CalkGeneral)

	_, err = s.st.SetStatementSettings(s.ctx, connect.NewRequest(&pb.SetStatementSettingsRequest{Settings: &pb.StatementSettings{PphFinalRateBp: 20_000}}))
	requireToken(t, err, connect.CodeInvalidArgument, "statement.tax_rate_invalid")
	_, err = s.st.SetStatementSettings(s.ctx, connect.NewRequest(&pb.SetStatementSettingsRequest{Settings: &pb.StatementSettings{PphFinalStartMonth: "2026-13"}}))
	requireToken(t, err, connect.CodeInvalidArgument, "statement.month_invalid")

	// Admin reads the same.
	admin := servicetest.CtxAs(s.ctx, "PHARMACIST", s.owner)
	got, err = s.st.GetStatementSettings(admin, connect.NewRequest(&pb.GetStatementSettingsRequest{}))
	require.NoError(t, err)
	require.Equal(t, "Bu Sari", got.Msg.Settings.SignerName)
}
