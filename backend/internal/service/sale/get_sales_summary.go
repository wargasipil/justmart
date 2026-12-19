package sale

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// GetSalesSummary aggregates over the SAME filters as ListSales across ALL
// matching rows (not one page).
func (s *SaleService) GetSalesSummary(
	ctx context.Context,
	req *connect.Request[posifacev1.GetSalesSummaryRequest],
) (*connect.Response[posifacev1.GetSalesSummaryResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	warehouseID, err := common.ResolveWarehouse(ctx, s.db, caller)
	if err != nil {
		return nil, err
	}
	cashierID, err := resolveCashierFilter(caller, req.Msg.CashierUserId)
	if err != nil {
		return nil, err
	}
	filter := saleFilter{
		warehouseID: warehouseID, fromUnix: req.Msg.FromUnix, toUnix: req.Msg.ToUnix,
		status: req.Msg.Status, query: req.Msg.Query, cashierID: cashierID,
		paymentStatus: req.Msg.PaymentStatus, customerID: req.Msg.CustomerId,
		orderType: req.Msg.OrderType, openOrders: req.Msg.OpenOrders,
	}
	scope := func() *gorm.DB {
		return s.applySaleFilters(s.db.WithContext(ctx).Model(&model.Sale{}), filter)
	}

	var saleCount int64
	if err := scope().Count(&saleCount).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	var revenue int64
	if err := scope().Select("COALESCE(SUM(total), 0)").Scan(&revenue).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	// items_sold = SUM(base_qty) over sale_items whose sale matches the same filters.
	idSub := s.applySaleFilters(s.db.WithContext(ctx).Model(&model.Sale{}).Select("id"), filter)
	var itemsSold int64
	if err := s.db.WithContext(ctx).
		Table("sale_items").
		Where("sale_id IN (?)", idSub).
		Select("COALESCE(SUM(base_qty), 0)").
		Scan(&itemsSold).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	// outstanding = money still owed on the matching completed credit sales.
	var outstanding int64
	if err := scope().Where("status = ? AND is_credit AND settled_amount < total", saleStatusCompleted).
		Select("COALESCE(SUM(total - settled_amount), 0)").Scan(&outstanding).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	return connect.NewResponse(&posifacev1.GetSalesSummaryResponse{
		Outstanding: outstanding,
		SaleCount: saleCount,
		ItemsSold: itemsSold,
		Revenue:   revenue,
	}), nil
}
