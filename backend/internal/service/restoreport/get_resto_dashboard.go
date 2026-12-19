package restoreport

import (
	"context"
	"sort"

	"connectrpc.com/connect"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// topMenu is how many best sellers the dashboard shows.
const topMenu = 5

// GetRestoDashboard is the owner dashboard (resto_dash_1): the period's
// figures (and the period before), sales per hour, per order type with ojol
// per channel, the best sellers by portions with their food cost, the tables
// now and what needs doing now.
func (s *RestoReportService) GetRestoDashboard(
	ctx context.Context,
	req *connect.Request[posifacev1.GetRestoDashboardRequest],
) (*connect.Response[posifacev1.GetRestoDashboardResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	m := req.Msg
	if err := checkRange(m.FromUnix, m.ToUnix); err != nil {
		return nil, err
	}
	comparing := m.PrevFromUnix != 0 || m.PrevToUnix != 0
	if comparing {
		if err := checkRange(m.PrevFromUnix, m.PrevToUnix); err != nil {
			return nil, err
		}
	}
	wh, err := common.ResolveWarehouse(ctx, s.db, caller)
	if err != nil {
		return nil, err
	}
	orders, err := loadOrders(ctx, s.db, wh, m.FromUnix, m.ToUnix)
	if err != nil {
		return nil, err
	}
	cat, err := loadCatalog(ctx, s.db, orders)
	if err != nil {
		return nil, err
	}
	res := &posifacev1.GetRestoDashboardResponse{Now: total(orders, cat).figures()}

	if comparing {
		prev, err := loadOrders(ctx, s.db, wh, m.PrevFromUnix, m.PrevToUnix)
		if err != nil {
			return nil, err
		}
		pcat, err := loadCatalog(ctx, s.db, prev)
		if err != nil {
			return nil, err
		}
		res.Prev = total(prev, pcat).figures()
	} else {
		res.Prev = (&acc{}).figures()
	}

	for _, a := range hourRows(orders, cat) {
		res.SalesByHour = append(res.SalesByHour, a.sales)
	}
	res.OrderTypes = newRows().wire(dashboardTypeRows(orders, cat))

	menu := menuRows(orders, cat).order
	sort.SliceStable(menu, func(i, j int) bool {
		if menu[i].portions != menu[j].portions {
			return menu[i].portions > menu[j].portions
		}
		return menu[i].name < menu[j].name
	})
	for _, a := range menu {
		if len(res.TopMenu) == topMenu || a.portions <= 0 {
			break
		}
		res.TopMenu = append(res.TopMenu, a.row())
	}

	for _, o := range orders {
		if o.tableID != "" {
			res.TableOrders += o.sign
		}
	}
	var n int64
	if err := s.db.WithContext(ctx).Model(&model.DiningTable{}).Where("warehouse_id = ? AND active = ?", wh, true).Count(&n).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	res.TablesTotal = int32(n)
	if err := s.db.WithContext(ctx).Model(&model.Sale{}).
		Where("warehouse_id = ? AND status = ? AND table_id IS NOT NULL", wh, common.SaleStatusDraft).
		Distinct("table_id").Count(&n).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	res.TablesInUse = int32(n)

	if res.Actions, err = actions(ctx, s.db, wh); err != nil {
		return nil, err
	}
	return connect.NewResponse(res), nil
}
