package purchasing

import (
	"context"
	"errors"
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	purchasingifacev1 "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/internal/events"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// Supplier returns ("Retur ke pemasok", card RT1). See return.proto and
// docs/purchasing.md "Supplier returns".

const (
	returnPrepared  = "PREPARED"
	returnSent      = "SENT"
	returnDone      = "DONE"
	returnCancelled = "CANCELLED"

	settleReplace = "REPLACE"
	settleMoney   = "MONEY"

	moneyRefund = "REFUND"
	moneyCredit = "CREDIT"
	moneyBill   = "BILL"

	creditReturn  = "RETURN"
	creditPayment = "PAYMENT"
	creditCashout = "CASHOUT"

	refundSourceReturn = "RETURN"
	refundSourceCredit = "CREDIT"

	movementTypePurchase = "PURCHASE"

	// ReturnOverdueDays: a SENT return still open this many days after it
	// was sent is a reminder in the bell (Pemilik + Admin).
	ReturnOverdueDays = 14
)

var returnStatusToWire = map[string]purchasingifacev1.SupplierReturnStatus{
	returnPrepared:  purchasingifacev1.SupplierReturnStatus_SUPPLIER_RETURN_STATUS_PREPARED,
	returnSent:      purchasingifacev1.SupplierReturnStatus_SUPPLIER_RETURN_STATUS_SENT,
	returnDone:      purchasingifacev1.SupplierReturnStatus_SUPPLIER_RETURN_STATUS_DONE,
	returnCancelled: purchasingifacev1.SupplierReturnStatus_SUPPLIER_RETURN_STATUS_CANCELLED,
}

func returnStatusFromWire(s purchasingifacev1.SupplierReturnStatus) string {
	for k, v := range returnStatusToWire {
		if v == s {
			return k
		}
	}
	return ""
}

var reasonToStored = map[purchasingifacev1.ReturnReason]string{
	purchasingifacev1.ReturnReason_RETURN_REASON_DAMAGED:     "RUSAK",
	purchasingifacev1.ReturnReason_RETURN_REASON_EXPIRED:     "KEDALUWARSA",
	purchasingifacev1.ReturnReason_RETURN_REASON_NOT_SELLING: "TIDAK_LAKU",
	purchasingifacev1.ReturnReason_RETURN_REASON_OTHER:       "LAINNYA",
}

func reasonFromStored(s string) purchasingifacev1.ReturnReason {
	for k, v := range reasonToStored {
		if v == s {
			return k
		}
	}
	return purchasingifacev1.ReturnReason_RETURN_REASON_UNSPECIFIED
}

func moneyFormToWire(s string) purchasingifacev1.ReturnMoneyForm {
	switch s {
	case moneyRefund:
		return purchasingifacev1.ReturnMoneyForm_RETURN_MONEY_FORM_REFUND
	case moneyCredit:
		return purchasingifacev1.ReturnMoneyForm_RETURN_MONEY_FORM_CREDIT
	case moneyBill:
		return purchasingifacev1.ReturnMoneyForm_RETURN_MONEY_FORM_BILL
	}
	return purchasingifacev1.ReturnMoneyForm_RETURN_MONEY_FORM_UNSPECIFIED
}

func moneyFormFromWire(f purchasingifacev1.ReturnMoneyForm) string {
	switch f {
	case purchasingifacev1.ReturnMoneyForm_RETURN_MONEY_FORM_REFUND:
		return moneyRefund
	case purchasingifacev1.ReturnMoneyForm_RETURN_MONEY_FORM_CREDIT:
		return moneyCredit
	case purchasingifacev1.ReturnMoneyForm_RETURN_MONEY_FORM_BILL:
		return moneyBill
	}
	return ""
}

func creditKindToWire(s string) purchasingifacev1.SupplierCreditKind {
	switch s {
	case creditReturn:
		return purchasingifacev1.SupplierCreditKind_SUPPLIER_CREDIT_KIND_RETURN
	case creditPayment:
		return purchasingifacev1.SupplierCreditKind_SUPPLIER_CREDIT_KIND_PAYMENT
	case creditCashout:
		return purchasingifacev1.SupplierCreditKind_SUPPLIER_CREDIT_KIND_CASHOUT
	}
	return purchasingifacev1.SupplierCreditKind_SUPPLIER_CREDIT_KIND_UNSPECIFIED
}

// moneyMoment reads an optional unix "when" (0 = now), never in the future.
func moneyMoment(v int64, field string, now time.Time) (time.Time, error) {
	if v == 0 {
		return now, nil
	}
	t := time.Unix(v, 0)
	if t.After(now.Add(time.Minute)) {
		return time.Time{}, errDateFuture(field, t)
	}
	return t, nil
}

// lockReturn loads a return FOR UPDATE.
func lockReturn(tx *gorm.DB, id string) (*model.PurchaseReturn, error) {
	if strings.TrimSpace(id) == "" {
		return nil, errIDRequired()
	}
	var r model.PurchaseReturn
	err := common.RowLock(tx).Preload("Items").Where("id = ?", id).First(&r).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, errReturnNotFound(id)
	}
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return &r, nil
}

// supplierCreditBalance is a supplier's credit: the newest entry's
// balance_after (0 when none). Call with the supplier row locked.
func supplierCreditBalance(tx *gorm.DB, supplierID string) (int64, int64, error) {
	var last model.SupplierCreditEntry
	err := tx.Where("supplier_id = ?", supplierID).Order("seq DESC").Limit(1).Find(&last).Error
	if err != nil {
		return 0, 0, err
	}
	return last.BalanceAfter, last.Seq, nil
}

// lockSupplier takes the supplier row as the mutex of its credit.
func lockSupplier(tx *gorm.DB, supplierID string) (*model.Supplier, error) {
	var s model.Supplier
	err := common.RowLock(tx).Where("id = ?", supplierID).First(&s).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, errs404Supplier(supplierID)
	}
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return &s, nil
}

// postCredit appends one supplier-credit entry (the supplier row must be
// locked by the caller). A negative amount may not take the balance below 0.
func postCredit(tx *gorm.DB, e *model.SupplierCreditEntry) error {
	bal, seq, err := supplierCreditBalance(tx, e.SupplierID)
	if err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	if bal+e.Amount < 0 {
		return errCreditShort(tx, e.SupplierID, bal, -e.Amount)
	}
	e.Seq = seq + 1
	e.BalanceAfter = bal + e.Amount
	if err := tx.Create(e).Error; err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	return nil
}

// recordSupplierRefund writes the money-in row and its event (Keuangan posts
// it into the account; supplier_refund_recorded).
func recordSupplierRefund(tx *gorm.DB, r *model.SupplierRefund, warehouseID string) error {
	if err := tx.Create(r).Error; err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	if _, err := events.Enqueue(tx, events.TopicSupplierRefundRecorded, events.SupplierRefundRecorded{
		RefundID:    r.ID,
		SupplierID:  r.SupplierID,
		AccountID:   r.AccountID,
		WarehouseID: warehouseID,
		Amount:      r.Amount,
		Source:      r.Source,
		OccurredAt:  r.ReceivedAt.Unix(),
		ActorID:     r.UserID,
	}); err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	return nil
}

// activeAccount checks a Kas & bank account exists and is active.
func activeAccount(tx *gorm.DB, id string) error {
	var acc model.FinancialAccount
	if err := tx.Select("id, name, status").Where("id = ?", id).First(&acc).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return errAccountNotFound(id)
		}
		return connect.NewError(connect.CodeInternal, err)
	}
	if acc.Status != "ACTIVE" {
		return errAccountArchived(acc.ID, acc.Name)
	}
	return nil
}

// lineValue is a return line's worth at the lot's cost: whole packs at the
// lot's exact pack price when the unit is that pack (as CreateReceipt stamps
// it), else base qty x the per-base cost.
func lineValue(lot *model.Batch, qty int32, factor int64) int64 {
	if factor > 1 && lot.CostPackPrice > 0 && lot.CostPackFactor == factor {
		return int64(qty) * lot.CostPackPrice
	}
	return int64(qty) * factor * lot.CostPrice
}

// ---- reads ----

// returnsToProto hydrates returns for the wire: items with their names,
// supplier / order / warehouse names, the Penyelesaian figures and, with
// withSettlements, the rounds. Batch-loaded, no N+1.
func returnsToProto(ctx context.Context, db *gorm.DB, rows []model.PurchaseReturn, withSettlements bool, now time.Time) ([]*purchasingifacev1.PurchaseReturn, error) {
	db = db.WithContext(ctx)
	out := make([]*purchasingifacev1.PurchaseReturn, 0, len(rows))
	if len(rows) == 0 {
		return out, nil
	}
	ids := make([]string, 0, len(rows))
	var supIDs, poIDs, whIDs, prodIDs, lotIDs []string
	for i := range rows {
		r := &rows[i]
		ids = append(ids, r.ID)
		if r.SupplierID != nil {
			supIDs = append(supIDs, *r.SupplierID)
		}
		if r.PurchaseOrderID != nil {
			poIDs = append(poIDs, *r.PurchaseOrderID)
		}
		whIDs = append(whIDs, r.WarehouseID)
		for _, it := range r.Items {
			prodIDs = append(prodIDs, it.ProductID)
			lotIDs = append(lotIDs, it.BatchID)
			if it.ReplacementProductID != nil {
				prodIDs = append(prodIDs, *it.ReplacementProductID)
			}
		}
	}
	var sets []model.PurchaseReturnSettlement
	if err := db.Where("purchase_return_id IN ?", ids).Order("settled_at, created_at, id").Find(&sets).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	setByID := map[string]*model.PurchaseReturnSettlement{}
	for i := range sets {
		setByID[sets[i].ID] = &sets[i]
		if sets[i].PurchaseOrderID != nil {
			poIDs = append(poIDs, *sets[i].PurchaseOrderID)
		}
	}
	supNames := map[string]string{}
	if len(supIDs) > 0 {
		var ss []model.Supplier
		if err := db.Select("id, name").Where("id IN ?", common.DedupeIDs(supIDs)).Find(&ss).Error; err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		for _, s := range ss {
			supNames[s.ID] = s.Name
		}
	}
	poNos := map[string]string{}
	if len(poIDs) > 0 {
		var ps []model.PurchaseOrder
		if err := db.Select("id, po_no").Where("id IN ?", common.DedupeIDs(poIDs)).Find(&ps).Error; err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		for _, p := range ps {
			poNos[p.ID] = common.Deref(p.PoNo)
		}
	}
	whNames := map[string]string{}
	{
		var ws []model.Warehouse
		if err := db.Select("id, name").Where("id IN ?", common.DedupeIDs(whIDs)).Find(&ws).Error; err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		for _, w := range ws {
			whNames[w.ID] = w.Name
		}
	}
	type prodRow struct{ ID, Name, Sku string }
	prods := map[string]prodRow{}
	if len(prodIDs) > 0 {
		var ps []prodRow
		if err := db.Table("products").Select("id, name, sku").Where("id IN ?", common.DedupeIDs(prodIDs)).Scan(&ps).Error; err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		for _, p := range ps {
			prods[p.ID] = p
		}
	}
	lots := map[string]model.Batch{}
	if len(lotIDs) > 0 {
		var bs []model.Batch
		if err := db.Select("id, batch_number, expiry_date, expiry_source").Where("id IN ?", common.DedupeIDs(lotIDs)).Find(&bs).Error; err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		for _, b := range bs {
			lots[b.ID] = b
		}
	}

	for i := range rows {
		r := &rows[i]
		pb := purchaseReturnToProto(r)
		pb.SupplierName = supNames[common.Deref(r.SupplierID)]
		pb.PoNo = poNos[common.Deref(r.PurchaseOrderID)]
		pb.WarehouseName = whNames[r.WarehouseID]
		pb.LineCount = int32(len(r.Items))
		for j, it := range r.Items {
			ip := pb.Items[j]
			ip.ProductName = prods[it.ProductID].Name
			ip.ProductSku = prods[it.ProductID].Sku
			if b, ok := lots[it.BatchID]; ok {
				ip.BatchNumber = b.BatchNumber
				if b.ExpirySource != common.ExpirySourceNone {
					ip.ExpiryDate = b.ExpiryDate.Format(common.DateLayout)
				}
			}
			if it.ReplacementProductID != nil {
				ip.ReplacementProductName = prods[*it.ReplacementProductID].Name
			}
			if it.SettlementID == nil {
				if r.Status != returnCancelled {
					pb.OpenAmount += it.Value
					pb.OpenLineCount++
				}
				continue
			}
			pb.LossAmount += it.LossAmount
			if it.SettleKind == settleReplace {
				pb.ReplacedAmount += it.SettledAmount
				continue
			}
			if s := setByID[*it.SettlementID]; s != nil {
				switch s.MoneyForm {
				case moneyRefund:
					pb.RefundedAmount += it.SettledAmount
				case moneyCredit:
					pb.CreditAmount += it.SettledAmount
				case moneyBill:
					pb.BillAmount += it.SettledAmount
				}
			}
		}
		if r.Status == returnSent && r.SentAt != nil {
			days := int32(now.Sub(*r.SentAt).Hours() / 24)
			pb.DaysSinceSent = days
			pb.Overdue = pb.OpenLineCount > 0 && days >= ReturnOverdueDays
		}
		if withSettlements {
			for _, s := range sets {
				if s.PurchaseReturnID != r.ID {
					continue
				}
				pb.Settlements = append(pb.Settlements, &purchasingifacev1.PurchaseReturnSettlement{
					Id:               s.ID,
					PurchaseReturnId: s.PurchaseReturnID,
					MoneyForm:        moneyFormToWire(s.MoneyForm),
					AccountId:        common.Deref(s.AccountID),
					PurchaseOrderId:  common.Deref(s.PurchaseOrderID),
					PoNo:             poNos[common.Deref(s.PurchaseOrderID)],
					MoneyAmount:      s.MoneyAmount,
					ReplacedAmount:   s.ReplacedValue,
					LossAmount:       s.LossAmount,
					SettledAt:        s.SettledAt.Unix(),
					Note:             s.Note,
					UserId:           s.UserID,
					CreatedAt:        s.CreatedAt.Unix(),
				})
			}
		}
		out = append(out, pb)
	}
	return out, nil
}

// fullProto loads one return and hydrates it with its settlements.
func (p *PurchaseReturns) fullProto(ctx context.Context, id string) (*purchasingifacev1.PurchaseReturn, error) {
	r, err := p.loadFull(ctx, id)
	if err != nil {
		return nil, err
	}
	out, err := returnsToProto(ctx, p.db, []model.PurchaseReturn{*r}, true, time.Now())
	if err != nil {
		return nil, err
	}
	return out[0], nil
}
