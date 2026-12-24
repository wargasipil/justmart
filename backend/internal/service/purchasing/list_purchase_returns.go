package purchasing

import (
	"context"
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	purchasingifacev1 "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// returnFilter is what ListPurchaseReturns and GetPurchaseReturnsSummary
// share (summary parity: the chips count the list's set).
type returnFilter struct {
	purchaseOrderID, supplierID, query, batchID string
	from, to                                    int64
}

func applyReturnFilters(db *gorm.DB, q *gorm.DB, f returnFilter) *gorm.DB {
	if f.purchaseOrderID != "" {
		// The order's own returns, and those settled on it (Potong tagihan).
		q = q.Where("(purchase_returns.purchase_order_id = ? OR EXISTS (SELECT 1 FROM purchase_return_settlements s "+
			"WHERE s.purchase_return_id = purchase_returns.id AND s.purchase_order_id = ?))", f.purchaseOrderID, f.purchaseOrderID)
	}
	if f.supplierID != "" {
		q = q.Where("purchase_returns.supplier_id = ?", f.supplierID)
	}
	if f.batchID != "" {
		q = q.Where("EXISTS (SELECT 1 FROM purchase_return_items i WHERE i.purchase_return_id = purchase_returns.id AND i.batch_id = ?)", f.batchID)
	}
	if s := strings.TrimSpace(f.query); s != "" {
		like := "%" + s + "%"
		op := common.LikeOp(db)
		q = q.Where("(purchase_returns.return_no "+op+" ? OR EXISTS (SELECT 1 FROM suppliers sp WHERE sp.id = purchase_returns.supplier_id AND sp.name "+op+" ?))", like, like)
	}
	if f.from > 0 {
		q = q.Where("purchase_returns.created_at >= ?", time.Unix(f.from, 0))
	}
	if f.to > 0 {
		q = q.Where("purchase_returns.created_at < ?", time.Unix(f.to, 0))
	}
	return q
}

// overdueBefore: a SENT return sent before this moment is overdue (open
// lines are implied: a return with none is DONE).
func overdueBefore(now time.Time) time.Time {
	return now.AddDate(0, 0, -ReturnOverdueDays)
}

// ListPurchaseReturns lists supplier returns, newest first, paged. Filters:
// order, supplier, lot, statuses / Perlu tindakan / overdue (the bell's
// reminder), a search on the return no. or supplier name, a created range.
func (p *PurchaseReturns) ListPurchaseReturns(
	ctx context.Context,
	req *connect.Request[purchasingifacev1.ListPurchaseReturnsRequest],
) (*connect.Response[purchasingifacev1.ListPurchaseReturnsResponse], error) {
	limit, offset := common.NormPage(req.Msg.Limit, req.Msg.Offset)
	now := time.Now()
	f := returnFilter{
		purchaseOrderID: req.Msg.PurchaseOrderId, supplierID: req.Msg.SupplierId, query: req.Msg.Query,
		batchID: req.Msg.BatchId, from: req.Msg.FromUnix, to: req.Msg.ToUnix,
	}
	db := p.db.WithContext(ctx)
	// One filter closure feeds both the count and the page, so the two can't
	// drift. Preload("Items") is on the PAGE query only.
	applyFilters := func(q *gorm.DB) *gorm.DB {
		q = applyReturnFilters(db, q.Model(&model.PurchaseReturn{}), f)
		switch {
		case req.Msg.OverdueOnly:
			q = q.Where("purchase_returns.status = ? AND purchase_returns.sent_at <= ?", returnSent, overdueBefore(now))
		case req.Msg.NeedsAction:
			q = q.Where("purchase_returns.status IN ?", []string{returnPrepared, returnSent})
		case len(req.Msg.Statuses) > 0:
			var ss []string
			for _, s := range req.Msg.Statuses {
				if v := returnStatusFromWire(s); v != "" {
					ss = append(ss, v)
				}
			}
			if len(ss) > 0 {
				q = q.Where("purchase_returns.status IN ?", ss)
			}
		}
		return q
	}
	var total int64
	if err := applyFilters(db).Count(&total).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	var rows []model.PurchaseReturn
	if err := applyFilters(db).
		Preload("Items").
		Order("purchase_returns.created_at DESC, purchase_returns.id DESC").
		Offset(offset).Limit(limit).
		Find(&rows).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out, err := returnsToProto(ctx, p.db, rows, false, now)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&purchasingifacev1.ListPurchaseReturnsResponse{
		Returns: out,
		Total:   int32(total),
	}), nil
}
