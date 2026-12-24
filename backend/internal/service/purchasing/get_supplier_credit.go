package purchasing

import (
	"context"
	"strings"
	"time"

	"connectrpc.com/connect"

	purchasingifacev1 "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
)

// GetSupplierCredit is the supplier page's "Retur & saldo" tiles (card RT1):
// Saldo di pemasok, Retur belum selesai (value + count of the Disiapkan /
// Dikirim returns' open lines) and Kerugian retur this calendar year.
func (p *PurchaseReturns) GetSupplierCredit(
	ctx context.Context,
	req *connect.Request[purchasingifacev1.GetSupplierCreditRequest],
) (*connect.Response[purchasingifacev1.GetSupplierCreditResponse], error) {
	sid := strings.TrimSpace(req.Msg.SupplierId)
	if sid == "" {
		return nil, errs.Required("purchasing.supplier_required", "supplier_id")
	}
	db := p.db.WithContext(ctx)
	var n int64
	if err := db.Model(&model.Supplier{}).Where("id = ?", sid).Count(&n).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if n == 0 {
		return nil, errs404Supplier(sid)
	}
	bal, _, err := supplierCreditBalance(db, sid)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out := &purchasingifacev1.GetSupplierCreditResponse{SupplierId: sid, Balance: bal}
	var open struct {
		Total int64
		N     int64
	}
	if err := db.Table("purchase_returns r").
		Joins("JOIN purchase_return_items i ON i.purchase_return_id = r.id").
		Where("r.supplier_id = ? AND r.status IN ? AND i.settlement_id IS NULL", sid, []string{returnPrepared, returnSent}).
		Select("COALESCE(SUM(i.value), 0) AS total, COUNT(DISTINCT r.id) AS n").Scan(&open).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out.OpenReturnsAmount, out.OpenReturns = open.Total, int32(open.N)
	now := time.Now()
	yearStart := time.Date(now.Year(), 1, 1, 0, 0, 0, 0, time.Local)
	if err := db.Table("purchase_return_items i").
		Joins("JOIN purchase_returns r ON r.id = i.purchase_return_id").
		Joins("JOIN purchase_return_settlements s ON s.id = i.settlement_id").
		Where("r.supplier_id = ? AND s.settled_at >= ?", sid, yearStart).
		Select("COALESCE(SUM(i.loss_amount), 0)").Scan(&out.LossThisYear).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return connect.NewResponse(out), nil
}
