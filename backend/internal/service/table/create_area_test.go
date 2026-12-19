package table_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// acceptance: RESTO-72
func TestCreateArea_NamesUniquePerOutlet(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	r, err := e.svc.CreateArea(e.ctx, connect.NewRequest(&posifacev1.CreateAreaRequest{Name: "  Dalam  "}))
	require.NoError(t, err)
	require.Equal(t, "Dalam", r.Msg.Area.Name)
	teras, err := e.svc.CreateArea(e.ctx, connect.NewRequest(&posifacev1.CreateAreaRequest{Name: "Teras"}))
	require.NoError(t, err)
	require.Greater(t, teras.Msg.Area.SortOrder, r.Msg.Area.SortOrder, "a new area goes last")

	_, err = e.svc.CreateArea(e.ctx, connect.NewRequest(&posifacev1.CreateAreaRequest{Name: "dalam"}))
	require.Equal(t, connect.CodeAlreadyExists, connect.CodeOf(err))
	require.Equal(t, "table.area_name_taken", tokenOf(err))
	_, err = e.svc.CreateArea(e.ctx, connect.NewRequest(&posifacev1.CreateAreaRequest{Name: " "}))
	require.Equal(t, "table.name_required", tokenOf(err))
}
