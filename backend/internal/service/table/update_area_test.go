package table_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// acceptance: RESTO-72
func TestUpdateArea_RenameAndMove(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	dalam := e.area(t, "Dalam")
	e.area(t, "Teras")
	e.table(t, dalam, "1", 2)
	order := int32(9)
	r, err := e.svc.UpdateArea(e.ctx, connect.NewRequest(&posifacev1.UpdateAreaRequest{Id: dalam, Name: "Ruang dalam", SortOrder: &order}))
	require.NoError(t, err)
	require.Equal(t, "Ruang dalam", r.Msg.Area.Name)
	require.Equal(t, int32(9), r.Msg.Area.SortOrder)
	require.Equal(t, int32(1), r.Msg.Area.TableCount)

	_, err = e.svc.UpdateArea(e.ctx, connect.NewRequest(&posifacev1.UpdateAreaRequest{Id: dalam, Name: "TERAS"}))
	require.Equal(t, "table.area_name_taken", tokenOf(err))
	_, err = e.svc.UpdateArea(e.ctx, connect.NewRequest(&posifacev1.UpdateAreaRequest{Id: "00000000-0000-4000-8000-000000000001", Name: "X"}))
	require.Equal(t, connect.CodeNotFound, connect.CodeOf(err))
}
