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

func (s *SaleService) ListSales(
	ctx context.Context,
	req *connect.Request[posifacev1.ListSalesRequest],
) (*connect.Response[posifacev1.ListSalesResponse], error) {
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
	limit, offset := common.NormPage(req.Msg.Limit, req.Msg.Offset)
	applyFilters := func(q *gorm.DB) *gorm.DB {
		return s.applySaleFilters(q, saleFilter{
			warehouseID: warehouseID, fromUnix: req.Msg.FromUnix, toUnix: req.Msg.ToUnix,
			status: req.Msg.Status, query: req.Msg.Query, cashierID: cashierID,
			paymentStatus: req.Msg.PaymentStatus, customerID: req.Msg.CustomerId,
			orderType: req.Msg.OrderType, openOrders: req.Msg.OpenOrders,
		})
	}

	var total int64
	if err := applyFilters(s.db.WithContext(ctx).Model(&model.Sale{})).Count(&total).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	var rows []model.Sale
	// Tenders too: Pesanan names a split bill's methods ("Tunai + QRIS", R10).
	if err := applyFilters(withItems(s.db.WithContext(ctx)).
		Preload("Tenders", func(q *gorm.DB) *gorm.DB { return q.Order("sort_order") })).
		Order("created_at DESC").Order("id DESC").Offset(offset).Limit(limit).Find(&rows).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out := make([]*posifacev1.Sale, 0, len(rows))
	for i := range rows {
		out = append(out, saleToProto(&rows[i]))
	}
	if err := s.enrichSaleNames(ctx, out); err != nil {
		return nil, err
	}
	return connect.NewResponse(&posifacev1.ListSalesResponse{
		Sales: out,
		Total: int32(total),
	}), nil
}
