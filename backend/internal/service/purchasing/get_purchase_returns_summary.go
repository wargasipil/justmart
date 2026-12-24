package purchasing

import (
	"context"
	"time"

	"connectrpc.com/connect"

	purchasingifacev1 "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/internal/model"
)

// GetPurchaseReturnsSummary counts the Retur list's status chips and the open
// value over the same filters as ListPurchaseReturns (applyReturnFilters).
func (p *PurchaseReturns) GetPurchaseReturnsSummary(
	ctx context.Context,
	req *connect.Request[purchasingifacev1.GetPurchaseReturnsSummaryRequest],
) (*connect.Response[purchasingifacev1.GetPurchaseReturnsSummaryResponse], error) {
	db := p.db.WithContext(ctx)
	f := returnFilter{supplierID: req.Msg.SupplierId, query: req.Msg.Query, from: req.Msg.FromUnix, to: req.Msg.ToUnix}
	var counts []struct {
		Status string
		N      int64
	}
	if err := applyReturnFilters(db, db.Model(&model.PurchaseReturn{}), f).
		Select("purchase_returns.status AS status, COUNT(*) AS n").
		Group("purchase_returns.status").Scan(&counts).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out := &purchasingifacev1.GetPurchaseReturnsSummaryResponse{}
	for _, c := range counts {
		n := int32(c.N)
		out.All += n
		switch c.Status {
		case returnPrepared:
			out.Prepared += n
			out.NeedsAction += n
		case returnSent:
			out.Sent += n
			out.NeedsAction += n
		case returnDone:
			out.Done += n
		case returnCancelled:
			out.Cancelled += n
		}
	}
	var open int64
	if err := applyReturnFilters(db, db.Model(&model.PurchaseReturn{}), f).
		Joins("JOIN purchase_return_items i ON i.purchase_return_id = purchase_returns.id").
		Where("purchase_returns.status IN ? AND i.settlement_id IS NULL", []string{returnPrepared, returnSent}).
		Select("COALESCE(SUM(i.value), 0)").Scan(&open).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out.OpenAmount = open
	var overdue int64
	if err := applyReturnFilters(db, db.Model(&model.PurchaseReturn{}), f).
		Where("purchase_returns.status = ? AND purchase_returns.sent_at <= ?", returnSent, overdueBefore(time.Now())).
		Count(&overdue).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out.Overdue = int32(overdue)
	return connect.NewResponse(out), nil
}
