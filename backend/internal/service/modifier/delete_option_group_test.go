package modifier_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/model"
	modsvc "github.com/justmart/backend/internal/service/modifier"
)

// acceptance: RESTO-58
func TestDeleteOptionGroup_RemovesItsOptions(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	dish := e.dish(t, "MN-1", "Nasi Goreng", 32000)
	level, _ := e.group(t, dish, "Level pedas", true, 1)
	e.option(t, level, "Level 1", 0, false)
	g, _ := e.group(t, dish, "Tambahan", false, 3)
	telur, _ := e.option(t, g, "Telur ceplok", 4000, false)
	itemID := soldLine(t, e, dish, telur)

	r, err := e.svc.DeleteOptionGroup(e.ctx, connect.NewRequest(&inventoryifacev1.DeleteOptionGroupRequest{Id: g}))
	require.NoError(t, err)
	require.Equal(t, []string{"Level pedas"}, groupNames(r.Msg.Options))
	var n int64
	require.NoError(t, e.db.Model(&model.MenuOption{}).Where("group_id = ?", g).Count(&n).Error)
	require.Zero(t, n)
	require.NoError(t, e.db.Model(&model.SaleItemOption{}).Where("sale_item_id = ?", itemID).Count(&n).Error)
	require.Equal(t, int64(1), n, "the sold line keeps its option")

	_, err = e.svc.DeleteOptionGroup(e.ctx, connect.NewRequest(&inventoryifacev1.DeleteOptionGroupRequest{Id: g}))
	requireToken(t, err, connect.CodeNotFound, modsvc.TokenGroupNotFound)
}
