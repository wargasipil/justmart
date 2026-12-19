package shift_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// "Wajib buka kasir" is off until the owner turns it on.
// acceptance: SHIFT-7
func TestGetShiftSettings_OffByDefault(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	res, err := e.svc.GetShiftSettings(e.ctx, connect.NewRequest(&posifacev1.GetShiftSettingsRequest{}))
	require.NoError(t, err)
	require.False(t, res.Msg.RequireShift)
}
