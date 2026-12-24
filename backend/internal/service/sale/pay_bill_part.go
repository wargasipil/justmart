package sale

import (
	"context"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/history"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// PayBillPart pays the next part of a bill split equally (Pisah bill > Bagi
// rata, card R7): every guest pays their share on their own, by any method.
// A paid part is a sale_tenders row (part_no) on the still-DRAFT bill, and
// the bill is frozen from the first part on (draftForUpdate refuses line
// changes: sale.bill_part_paid). The last part completes the sale with every
// part as its tenders (payment SPLIT, Keuangan per account), so the table is
// free once its last bill is paid. Restaurant only (business gate).
func (s *SaleService) PayBillPart(
	ctx context.Context,
	req *connect.Request[posifacev1.PayBillPartRequest],
) (*connect.Response[posifacev1.PayBillPartResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	method, ok := tenderMethodToString(req.Msg.Method)
	if !ok {
		return nil, errTenderInvalid()
	}
	now := time.Now()
	res := &posifacev1.PayBillPartResponse{}
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var sale model.Sale
		if err := common.RowLock(tx).Where("id = ?", req.Msg.SaleId).First(&sale).Error; err != nil {
			if err == gorm.ErrRecordNotFound {
				return errSaleNotFound(req.Msg.SaleId)
			}
			return connect.NewError(connect.CodeInternal, err)
		}
		if sale.Status != saleStatusDraft {
			return errNotDraft(&sale)
		}
		if sale.SplitParts < 2 {
			return saleErr(connect.CodeFailedPrecondition, "sale.not_split_equal", &posifacev1.SaleServiceErr{
				Error: &posifacev1.SaleServiceErr_NotSplitEqual{NotSplitEqual: &posifacev1.NotSplitEqualErr{}},
			})
		}
		// The shift is checked on every part: each part's cash goes into
		// a drawer now.
		requireShift, err := common.GetRequireShift(ctx, tx)
		if err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if _, err := common.TillShift(tx, req.Msg.ShiftId, common.Deref(sale.WarehouseID), requireShift); err != nil {
			return err
		}
		// The first part reads the total the bill has now (the service
		// charge follows the setting while DRAFT); after it the bill is
		// frozen.
		parts, err := loadTenders(tx, sale.ID)
		if err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if len(parts) == 0 {
			var n int64
			if err := tx.Model(&model.SaleItem{}).Where("sale_id = ?", sale.ID).Count(&n).Error; err != nil {
				return connect.NewError(connect.CodeInternal, err)
			}
			if n == 0 {
				return errCartEmpty()
			}
			if err := recomputeSaleTotals(tx, sale.ID); err != nil {
				return err
			}
			if err := tx.Where("id = ?", sale.ID).First(&sale).Error; err != nil {
				return connect.NewError(connect.CodeInternal, err)
			}
		}
		var paid int64
		for _, p := range parts {
			paid += p.Amount
		}
		partNo := int32(len(parts)) + 1
		amount := common.NextPartAmount(sale.Total, paid, sale.SplitParts, int32(len(parts)))
		received := amount
		if method == tenderCash && req.Msg.Received != 0 {
			if req.Msg.Received < amount {
				return errPaidTooLow(req.Msg.Received, amount)
			}
			received = req.Msg.Received
		}
		t := model.SaleTender{
			SaleID: sale.ID, Method: method, PaymentSource: tenderSource(method),
			Amount: amount, Received: received, SortOrder: partNo, PartNo: partNo,
		}
		acc, err := common.TakingsAccount(tx, common.Deref(sale.WarehouseID), t.PaymentSource)
		if err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if acc != "" {
			t.AccountID = &acc
		}
		if err := tx.Create(&t).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		res.PartNo, res.Amount, res.Change = partNo, amount, received-amount
		// Riwayat: "Bagian 2 dari 3 dibayar" (card HS1).
		if err := recordSaleBy(tx, caller, sale.ID, history.SalePartPaid, history.D{
			"part": partNo, "of": sale.SplitParts, "amount": amount, "method": method, "account": accountName(tx, acc),
		}); err != nil {
			return err
		}
		if partNo < sale.SplitParts {
			return tx.Model(&sale).Update("updated_at", now).Error
		}
		// The last part: the sale completes with every part as a tender.
		res.Completed = true
		all := append(parts, t)
		return s.completeTx(ctx, tx, caller, &sale, completeInput{
			split: true, paymentStr: paymentSplit, tenders: all, tendersSaved: true, shiftID: req.Msg.ShiftId,
		}, now)
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	full, err := s.loadFull(ctx, req.Msg.SaleId)
	if err != nil {
		return nil, err
	}
	out, err := s.fullToProto(ctx, full)
	if err != nil {
		return nil, err
	}
	res.Sale = out
	return connect.NewResponse(res), nil
}

// checkSavedTenders is saveTenders for tenders already on the bill (the paid
// parts of a Bagi rata bill): they must add up to the (recomputed) total.
// Returns what was handed over in all.
func checkSavedTenders(tx *gorm.DB, sale *model.Sale, tenders []model.SaleTender) (int64, error) {
	var total int64
	if err := tx.Model(&model.Sale{}).Where("id = ?", sale.ID).Select("total").Scan(&total).Error; err != nil {
		return 0, connect.NewError(connect.CodeInternal, err)
	}
	var sum, paid int64
	for _, t := range tenders {
		sum += t.Amount
		paid += t.Received
	}
	if sum != total {
		return 0, errSplitSumMismatch(connect.CodeFailedPrecondition, sum, total)
	}
	sale.Tenders = tenders
	return paid, nil
}
