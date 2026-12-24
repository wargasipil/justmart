package purchasing

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	purchasingifacev1 "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/history"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// SettleSupplierReturn is one "Selesaikan" round of a Dikirim return (card
// RT1). Each named open line is settled once and closes:
//   - REPLACE: goods instead (a new lot into the return's warehouse, a
//     PURCHASE movement tagged with the line). The same product costs the
//     line's cost; another product needs an agreed value (at most the
//     line's) and its lot costs value / base qty.
//   - MONEY: the amount the supplier agreed (at most the line's value),
//     through the round's ONE money form: Uang kembali (into an account,
//     via the supplier_refund_recorded event), Saldo di pemasok (supplier
//     credit) or Potong tagihan (an open order of this supplier owes less).
//
// A settled value below the line's value is Kerugian retur (loss_amount).
// Lines not named stay open; the return is Selesai when none is. Refused
// inside closed books.
func (p *PurchaseReturns) SettleSupplierReturn(
	ctx context.Context,
	req *connect.Request[purchasingifacev1.SettleSupplierReturnRequest],
) (*connect.Response[purchasingifacev1.SettleSupplierReturnResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	if len(req.Msg.Lines) == 0 {
		return nil, errs.Required("purchasing.lines_required", "lines")
	}
	now := time.Now()
	settledAt, err := moneyMoment(req.Msg.SettledOn, "settled_on", now)
	if err != nil {
		return nil, err
	}
	form := moneyFormFromWire(req.Msg.MoneyForm)
	anyMoney := false
	for _, l := range req.Msg.Lines {
		switch l.Kind {
		case purchasingifacev1.ReturnSettleKind_RETURN_SETTLE_KIND_MONEY:
			anyMoney = true
		case purchasingifacev1.ReturnSettleKind_RETURN_SETTLE_KIND_REPLACE:
		default:
			return nil, errs.Required("purchasing.settle_kind_required", "kind")
		}
	}
	if !anyMoney {
		form = ""
	} else if form == "" {
		return nil, errs.Required("purchasing.money_form_required", "money_form")
	}

	err = p.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		ret, err := lockReturn(tx, req.Msg.Id)
		if err != nil {
			return err
		}
		if ret.Status != returnSent {
			return errReturnNotSettleable(ret)
		}
		if err := common.RefuseClosedPeriod(tx, settledAt); err != nil {
			return err
		}
		supplierID := common.Deref(ret.SupplierID)

		// The money form's target.
		var accountID *string
		var po *model.PurchaseOrder
		switch form {
		case moneyRefund:
			id := strings.TrimSpace(req.Msg.AccountId)
			if id == "" {
				return errs.Required("purchasing.account_required", "account_id")
			}
			if err := activeAccount(tx, id); err != nil {
				return err
			}
			accountID = &id
		case moneyBill:
			id := strings.TrimSpace(req.Msg.PurchaseOrderId)
			if id == "" {
				return errPORequired()
			}
			if po, err = (&PurchaseOrders{db: tx}).lockByID(tx, id); err != nil {
				return err
			}
			if po.SupplierID != supplierID || po.Status == poStatusDraft || po.Status == poStatusVoided {
				return errBillOrder(tx, po, 0)
			}
		case moneyCredit:
			if _, err := lockSupplier(tx, supplierID); err != nil {
				return err
			}
		}

		settlement := model.PurchaseReturnSettlement{
			PurchaseReturnID: ret.ID, MoneyForm: form, AccountID: accountID,
			SettledAt: settledAt, Note: strings.TrimSpace(req.Msg.Note), UserID: caller.UserID,
		}
		if po != nil {
			settlement.PurchaseOrderID = &po.ID
		}
		if err := tx.Create(&settlement).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}

		items := map[string]*model.PurchaseReturnItem{}
		for i := range ret.Items {
			items[ret.Items[i].ID] = &ret.Items[i]
		}
		for _, l := range req.Msg.Lines {
			it := items[l.ItemId]
			if it == nil {
				return errItemNotFound(tx, l.ItemId)
			}
			if it.SettlementID != nil {
				return errItemSettled(tx, it)
			}
			upd := map[string]any{"settlement_id": settlement.ID}
			var settled int64
			if l.Kind == purchasingifacev1.ReturnSettleKind_RETURN_SETTLE_KIND_MONEY {
				if l.ValueAmount < 0 {
					return errs.Min("purchasing.amount_invalid", "value_amount", 0)
				}
				if l.ValueAmount > it.Value {
					return errSettleOver(tx, it, l.ValueAmount)
				}
				settled = l.ValueAmount
				settlement.MoneyAmount += settled
				upd["settle_kind"] = settleMoney
			} else {
				rep, err := p.replace(ctx, tx, ret, it, l, settledAt, caller.UserID)
				if err != nil {
					return err
				}
				settled = rep.value
				settlement.ReplacedValue += settled
				upd["settle_kind"] = settleReplace
				upd["replacement_product_id"] = rep.productID
				upd["replacement_batch_id"] = rep.batchID
				upd["replacement_qty"] = rep.baseQty
			}
			loss := it.Value - settled
			settlement.LossAmount += loss
			upd["settled_amount"] = settled
			upd["loss_amount"] = loss
			if err := tx.Model(&model.PurchaseReturnItem{}).Where("id = ?", it.ID).Updates(upd).Error; err != nil {
				return connect.NewError(connect.CodeInternal, err)
			}
			sid := settlement.ID
			it.SettlementID = &sid
		}

		// The round's money.
		if m := settlement.MoneyAmount; m > 0 {
			switch form {
			case moneyRefund:
				if err := recordSupplierRefund(tx, &model.SupplierRefund{
					SupplierID: supplierID, Source: refundSourceReturn, Amount: m, AccountID: *accountID,
					PurchaseReturnSettlementID: &settlement.ID, ReceivedAt: settledAt,
					Note: common.Deref(ret.ReturnNo), UserID: caller.UserID,
				}, ret.WarehouseID); err != nil {
					return err
				}
			case moneyCredit:
				retID, setID := ret.ID, settlement.ID
				if err := postCredit(tx, &model.SupplierCreditEntry{
					SupplierID: supplierID, Kind: creditReturn, Amount: m, OccurredAt: settledAt,
					PurchaseReturnID: &retID, PurchaseReturnSettlementID: &setID,
					Note: common.Deref(ret.ReturnNo), UserID: caller.UserID,
				}); err != nil {
					return err
				}
			case moneyBill:
				if outstanding := po.OrderedTotal - po.PaidAmount - po.ReturnedAmount; m > outstanding {
					return errBillOver(tx, po, m)
				}
				if err := tx.Model(&model.PurchaseOrder{}).Where("id = ?", po.ID).
					Update("returned_amount", gorm.Expr("returned_amount + ?", m)).Error; err != nil {
					return connect.NewError(connect.CodeInternal, err)
				}
				// Riwayat on the order: the return took m off what it owes.
				if err := recordPO(ctx, tx, po.ID, history.POReturned, history.D{
					"return_no": common.Deref(ret.ReturnNo), "return_id": ret.ID, "value": m, "bill": true,
				}); err != nil {
					return err
				}
				// Owing less can finish the order (v2.0.1 rule, settle.go).
				if _, err := closeIfSettled(tx, po); err != nil {
					return connect.NewError(connect.CodeInternal, err)
				}
			}
		}
		if err := tx.Model(&settlement).Updates(map[string]any{
			"money_amount": settlement.MoneyAmount, "replaced_value": settlement.ReplacedValue, "loss_amount": settlement.LossAmount,
		}).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}

		open := 0
		for i := range ret.Items {
			if ret.Items[i].SettlementID == nil {
				open++
			}
		}
		upd := map[string]any{"updated_at": now}
		if open == 0 {
			upd["status"] = returnDone
			upd["done_at"] = settledAt
		}
		if err := tx.Model(ret).Updates(upd).Error; err != nil {
			return err
		}
		// Riwayat: this round, then "Selesai" when nothing is open.
		var rounds int64
		if err := tx.Model(&model.PurchaseReturnSettlement{}).Where("purchase_return_id = ?", ret.ID).Count(&rounds).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if err := recordRTN(ctx, tx, ret.ID, history.RTNSettled, history.D{
			"return_no": common.Deref(ret.ReturnNo), "round": rounds, "money_form": settlement.MoneyForm,
			"money": settlement.MoneyAmount, "replaced": settlement.ReplacedValue, "loss": settlement.LossAmount,
			"account": accountNameOf(tx, common.Deref(settlement.AccountID)), "open_lines": open,
		}); err != nil {
			return err
		}
		if open == 0 {
			return recordRTN(ctx, tx, ret.ID, history.RTNDone, history.D{"return_no": common.Deref(ret.ReturnNo)})
		}
		return nil
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	out, err := p.fullProto(ctx, req.Msg.Id)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&purchasingifacev1.SettleSupplierReturnResponse{PurchaseReturn: out}), nil
}

type replacement struct {
	productID, batchID string
	baseQty            int32
	value              int64
}

// replace receives the replacement goods of one line: a new lot (same
// supplier, the given batch no + expiry) into the return's warehouse.
func (p *PurchaseReturns) replace(ctx context.Context, tx *gorm.DB, ret *model.PurchaseReturn, it *model.PurchaseReturnItem,
	l *purchasingifacev1.SettleLineInput, at time.Time, userID string) (*replacement, error) {
	productID := strings.TrimSpace(l.ReplacementProductId)
	if productID == "" {
		productID = it.ProductID
	}
	var prod model.Product
	if err := tx.Select("id, name").Where("id = ?", productID).First(&prod).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, errs.NotFound("purchasing.product_not_found", "product", productID, "")
		}
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if l.Qty <= 0 {
		return nil, errQty()
	}
	unit, err := returnUnit(tx, productID, l.ProductUnitId)
	if err != nil {
		return nil, err
	}
	base := int64(l.Qty) * unit.Factor
	batchNo := strings.TrimSpace(l.BatchNumber)
	if batchNo == "" {
		return nil, errs.Required("purchasing.batch_number_required", "batch_number")
	}
	source := common.ExpirySourceEntered
	if strings.TrimSpace(l.ExpiryDate) == "" {
		ok, err := common.NoExpiryAllowed(ctx, tx, productID)
		if err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		if !ok {
			return nil, errs.Required("purchasing.expiry_required", "expiry_date")
		}
		source = common.ExpirySourceNone
	}
	expiry, ok := common.LotExpiry(l.ExpiryDate, source)
	if !ok {
		return nil, errDate("purchasing.expiry_invalid", "expiry_date", l.ExpiryDate)
	}

	// The replacement's value: agreed for another product (required), the
	// line's cost for the same one (the whole line when the qty matches).
	var value int64
	switch {
	case productID != it.ProductID || l.ValueAmount > 0:
		if l.ValueAmount <= 0 {
			return nil, errs.Min("purchasing.value_required", "value_amount", 1)
		}
		value = l.ValueAmount
	case base == int64(it.Qty):
		value = it.Value
	default:
		value = base * it.UnitCostPrice
	}
	if value > it.Value {
		return nil, errSettleOver(tx, it, value)
	}
	cost := (value + base/2) / base
	lot := model.Batch{
		ProductID: productID, SupplierID: ret.SupplierID, BatchNumber: batchNo,
		ExpiryDate: expiry, ExpirySource: source, CostPrice: cost, ReceivedAt: at,
	}
	if unit.Factor > 1 && value%int64(l.Qty) == 0 {
		lot.CostPackPrice, lot.CostPackFactor = value/int64(l.Qty), unit.Factor
	}
	if err := tx.Create(&lot).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	itemID := it.ID
	if err := tx.Create(&model.StockMovement{
		BatchID: lot.ID, Qty: int32(base), Type: movementTypePurchase,
		Reason: fmt.Sprintf("Ganti retur %s", common.Deref(ret.ReturnNo)),
		UserID: userID, WarehouseID: ret.WarehouseID,
		PurchaseReturnItemID: &itemID, CreatedAt: at,
	}).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	// Restaurant ingredients: close a deficit lot out of the new stock, as a
	// delivery does.
	if _, err := common.SettleDeficits(tx, productID, ret.WarehouseID, lot.ID, base, userID); err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return &replacement{productID: productID, batchID: lot.ID, baseQty: int32(base), value: value}, nil
}
