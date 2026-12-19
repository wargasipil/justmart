package table_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/service/common"
)

// acceptance: RESTO-79
func TestSetTableSettings_OpenTooLongMinutes(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	floor, err := e.svc.GetFloor(e.ctx, connect.NewRequest(&posifacev1.GetFloorRequest{}))
	require.NoError(t, err)
	require.Equal(t, int32(90), floor.Msg.OpenTooLongMinutes, "90 minutes by default")

	r, err := e.svc.SetTableSettings(e.ctx, connect.NewRequest(&posifacev1.SetTableSettingsRequest{OpenTooLongMinutes: 120}))
	require.NoError(t, err)
	require.Equal(t, int32(120), r.Msg.OpenTooLongMinutes)
	got, err := common.TableTooLongMin(context.Background(), e.db)
	require.NoError(t, err)
	require.Equal(t, int32(120), got)

	_, err = e.svc.SetTableSettings(e.ctx, connect.NewRequest(&posifacev1.SetTableSettingsRequest{OpenTooLongMinutes: 5}))
	require.Equal(t, "table.too_long_invalid", tokenOf(err))
}
