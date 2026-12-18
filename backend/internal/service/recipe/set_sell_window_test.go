package recipe_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
)

// acceptance: RESTO-18
func TestSetSellWindow_DaysAndHours(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	dish := e.item(t, "MN-1", "Bubur ayam", 15000, "")
	set := func(days int32, from, until string) (*inventoryifacev1.MenuAvailability, error) {
		r, err := e.svc.SetSellWindow(e.ctx, connect.NewRequest(&inventoryifacev1.SetSellWindowRequest{ProductId: dish, SellDays: days, SellFrom: from, SellUntil: until}))
		if err != nil {
			return nil, err
		}
		return r.Msg.Availability, nil
	}
	a, err := set(0b0011111, "06:00", "10:00")
	require.NoError(t, err)
	require.Equal(t, int32(0b0011111), a.SellDays)
	require.Equal(t, "06:00", a.SellFrom)
	// Every day = 0.
	a, err = set(0x7f, "", "")
	require.NoError(t, err)
	require.Equal(t, int32(0), a.SellDays)
	require.True(t, a.AvailableNow)

	_, err = set(200, "", "")
	requireToken(t, err, connect.CodeInvalidArgument, "recipe.sell_days_invalid")
	_, err = set(0, "25:00", "")
	requireToken(t, err, connect.CodeInvalidArgument, "recipe.sell_time_invalid")
	_, err = set(0, "08:00", "08:00")
	requireToken(t, err, connect.CodeInvalidArgument, "recipe.sell_time_invalid")
}
