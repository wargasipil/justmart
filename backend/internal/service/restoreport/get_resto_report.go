package restoreport

import (
	"context"

	"connectrpc.com/connect"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/service/common"
)

// GetRestoReport is one Analitik tab (resto_ana_1): its rows over the range
// and the range's total. Per menu carries each dish's category and the food
// cost target it is measured against.
func (s *RestoReportService) GetRestoReport(
	ctx context.Context,
	req *connect.Request[posifacev1.GetRestoReportRequest],
) (*connect.Response[posifacev1.GetRestoReportResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	if err := checkRange(req.Msg.FromUnix, req.Msg.ToUnix); err != nil {
		return nil, err
	}
	wh, err := common.ResolveWarehouse(ctx, s.db, caller)
	if err != nil {
		return nil, err
	}
	orders, err := loadOrders(ctx, s.db, wh, req.Msg.FromUnix, req.Msg.ToUnix)
	if err != nil {
		return nil, err
	}
	cat, err := loadCatalog(ctx, s.db, orders)
	if err != nil {
		return nil, err
	}

	var list []*acc
	switch req.Msg.View {
	case posifacev1.RestoReportView_RESTO_REPORT_VIEW_CATEGORY:
		list = categoryRows(orders, cat).bySales()
	case posifacev1.RestoReportView_RESTO_REPORT_VIEW_HOUR:
		list = hourRows(orders, cat)
	case posifacev1.RestoReportView_RESTO_REPORT_VIEW_ORDER_TYPE:
		list = typeRows(orders, cat)
	case posifacev1.RestoReportView_RESTO_REPORT_VIEW_CHANNEL:
		// "" = the Kasir (orders taken in the shop).
		list = orderRows(orders, cat, func(o *order) (string, string) {
			if typeKey(o) == typeOjol && o.channelID != "" {
				return o.channelID, o.channel
			}
			return "", ""
		}).bySales()
	case posifacev1.RestoReportView_RESTO_REPORT_VIEW_WAITER:
		r := orderRows(orders, cat, func(o *order) (string, string) { return o.personID, "" })
		ids := make([]string, 0, len(r.order))
		for _, a := range r.order {
			ids = append(ids, a.key)
		}
		names, err := userNames(ctx, s.db, ids)
		if err != nil {
			return nil, err
		}
		for _, a := range r.order {
			a.name = names[a.key]
		}
		list = r.bySales()
	default:
		list = menuRows(orders, cat).bySales()
	}
	return connect.NewResponse(&posifacev1.GetRestoReportResponse{
		Rows:  newRows().wire(list),
		Total: total(orders, cat).figures(),
	}), nil
}
