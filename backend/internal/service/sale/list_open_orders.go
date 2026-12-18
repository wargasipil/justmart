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

// ListOpenOrders lists the open orders of the caller's active warehouse
// ("Belum bayar", card R3): DRAFT sales sent to the kitchen and not paid yet,
// the one waiting longest first, with their items. Every till of the
// warehouse sees every open order (any cashier may take the payment).
// Restaurant only (the business gate refuses it in other shops).
func (s *SaleService) ListOpenOrders(
	ctx context.Context,
	req *connect.Request[posifacev1.ListOpenOrdersRequest],
) (*connect.Response[posifacev1.ListOpenOrdersResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	warehouseID, err := common.ResolveWarehouse(ctx, s.db, caller)
	if err != nil {
		return nil, err
	}
	limit, offset := common.NormPage(req.Msg.Limit, req.Msg.Offset)
	filter := func(q *gorm.DB) *gorm.DB {
		return q.Where("status = ? AND sent_at IS NOT NULL AND warehouse_id = ?", saleStatusDraft, warehouseID)
	}
	var total int64
	if err := filter(s.db.WithContext(ctx).Model(&model.Sale{})).Count(&total).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	var rows []model.Sale
	if err := filter(s.db.WithContext(ctx).Preload("Items")).
		Order("sent_at, id").Limit(limit).Offset(offset).Find(&rows).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out := make([]*posifacev1.Sale, 0, len(rows))
	for i := range rows {
		out = append(out, saleToProto(&rows[i]))
	}
	if err := s.enrichSaleNames(ctx, out); err != nil {
		return nil, err
	}
	return connect.NewResponse(&posifacev1.ListOpenOrdersResponse{Orders: out, Total: int32(total)}), nil
}
