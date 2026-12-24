package purchasing

import (
	"context"
	"strings"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	purchasingifacev1 "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// ListSupplierCreditEntries is a supplier's credit history, newest first,
// paged, with each entry's balance after it.
func (p *PurchaseReturns) ListSupplierCreditEntries(
	ctx context.Context,
	req *connect.Request[purchasingifacev1.ListSupplierCreditEntriesRequest],
) (*connect.Response[purchasingifacev1.ListSupplierCreditEntriesResponse], error) {
	sid := strings.TrimSpace(req.Msg.SupplierId)
	if sid == "" {
		return nil, errs.Required("purchasing.supplier_required", "supplier_id")
	}
	limit, offset := common.NormPage(req.Msg.Limit, req.Msg.Offset)
	db := p.db.WithContext(ctx)
	q := func() *gorm.DB { return db.Model(&model.SupplierCreditEntry{}).Where("supplier_id = ?", sid) }
	var total int64
	if err := q().Count(&total).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	var rows []model.SupplierCreditEntry
	if err := q().Order("seq DESC").Offset(offset).Limit(limit).Find(&rows).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out, err := creditEntriesToProto(db, rows)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&purchasingifacev1.ListSupplierCreditEntriesResponse{Entries: out, Total: int32(total)}), nil
}

func creditEntriesToProto(db *gorm.DB, rows []model.SupplierCreditEntry) ([]*purchasingifacev1.SupplierCreditEntry, error) {
	var retIDs, poIDs, refIDs []string
	for _, e := range rows {
		if e.PurchaseReturnID != nil {
			retIDs = append(retIDs, *e.PurchaseReturnID)
		}
		if e.PurchaseOrderID != nil {
			poIDs = append(poIDs, *e.PurchaseOrderID)
		}
		if e.SupplierRefundID != nil {
			refIDs = append(refIDs, *e.SupplierRefundID)
		}
	}
	retNo, poNo, refAcct := map[string]string{}, map[string]string{}, map[string]string{}
	if len(retIDs) > 0 {
		var rs []model.PurchaseReturn
		if err := db.Select("id, return_no").Where("id IN ?", common.DedupeIDs(retIDs)).Find(&rs).Error; err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		for _, r := range rs {
			retNo[r.ID] = common.Deref(r.ReturnNo)
		}
	}
	if len(poIDs) > 0 {
		var ps []model.PurchaseOrder
		if err := db.Select("id, po_no").Where("id IN ?", common.DedupeIDs(poIDs)).Find(&ps).Error; err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		for _, po := range ps {
			poNo[po.ID] = common.Deref(po.PoNo)
		}
	}
	if len(refIDs) > 0 {
		var fs []model.SupplierRefund
		if err := db.Select("id, account_id").Where("id IN ?", common.DedupeIDs(refIDs)).Find(&fs).Error; err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		for _, f := range fs {
			refAcct[f.ID] = f.AccountID
		}
	}
	out := make([]*purchasingifacev1.SupplierCreditEntry, 0, len(rows))
	for _, e := range rows {
		out = append(out, &purchasingifacev1.SupplierCreditEntry{
			Id: e.ID, SupplierId: e.SupplierID, Kind: creditKindToWire(e.Kind), Amount: e.Amount,
			BalanceAfter: e.BalanceAfter, OccurredAt: e.OccurredAt.Unix(),
			PurchaseReturnId: common.Deref(e.PurchaseReturnID), ReturnNo: retNo[common.Deref(e.PurchaseReturnID)],
			SupplierPaymentId: common.Deref(e.SupplierPaymentID),
			PurchaseOrderId:   common.Deref(e.PurchaseOrderID), PoNo: poNo[common.Deref(e.PurchaseOrderID)],
			AccountId: refAcct[common.Deref(e.SupplierRefundID)], Note: e.Note, UserId: e.UserID,
		})
	}
	return out, nil
}
