package purchasing

import (
	"context"
	"errors"
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"
	purchasingifacev1 "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/events"
	"github.com/justmart/backend/internal/history"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// PayPurchase records a payment against a purchase order: paid_amount grows
// (CLOSED once fully paid and received), a supplier_payments row keeps the
// history (date, paying account, note, who), and a supplier_payment_recorded
// event in the same transaction lets Keuangan post it out of the paying
// account. account_id "" = paid outside the accounts: recorded, not posted.
//
// A payment may not exceed what is still owed (ordered − paid − returned):
// purchasing.overpay. Paying ahead of delivery is fine (the order total is the
// limit, not what has arrived); once returns or an edit leave a supplier
// credit, nothing more can be paid on that order.
//
// credit_amount (card RT1) takes part of the payment from the supplier's
// credit (Saldo di pemasok): at most min(credit, what is owed). Only the rest
// leaves account_id, so only the rest posts to Keuangan; a payment fully
// covered by credit needs no account.
func (p *PurchasePayments) PayPurchase(
	ctx context.Context,
	req *connect.Request[purchasingifacev1.PayPurchaseRequest],
) (*connect.Response[purchasingifacev1.PayPurchaseResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	if req.Msg.PurchaseOrderId == "" {
		return nil, errPORequired()
	}
	if req.Msg.Amount <= 0 {
		return nil, errs.Min("purchasing.amount_invalid", "amount", 1)
	}
	now := time.Now()
	paidAt := now
	if req.Msg.PaidOn != 0 {
		paidAt = time.Unix(req.Msg.PaidOn, 0)
		if paidAt.After(now.Add(time.Minute)) {
			return nil, errPaidOnFuture(paidAt)
		}
	}
	accountID := strings.TrimSpace(req.Msg.AccountId)
	creditPart := req.Msg.CreditAmount
	if creditPart < 0 || creditPart > req.Msg.Amount {
		return nil, errs.Invalid("purchasing.credit_amount_invalid", &errorifacev1.InvalidFieldErr{
			Field: "credit_amount", Rule: "range", Min: 0, Max: req.Msg.Amount,
		})
	}
	accountPart := req.Msg.Amount - creditPart
	var creditLeft int64

	var paid, outstanding int64
	err = p.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		ordersSvc := &PurchaseOrders{db: tx}
		po, err := ordersSvc.lockByID(tx, req.Msg.PurchaseOrderId)
		if err != nil {
			return err
		}
		// Tutup buku: a payment dated inside the closed period is refused.
		if err := common.RefuseClosedPeriod(tx, paidAt); err != nil {
			return err
		}
		if po.Status == poStatusVoided {
			return errPOVoided(po)
		}
		// A Draf order is not sent yet: there is nothing to pay on it (the
		// screens hide Bayar on a draft; the server says so too).
		if po.Status == poStatusDraft {
			return errPODraft(po)
		}
		if req.Msg.Amount > po.OrderedTotal-po.PaidAmount-po.ReturnedAmount {
			return errOverpay(po, req.Msg.Amount)
		}
		// "Di luar akun" (San, 2026-12-15): once the shop keeps any active
		// Kas & bank account, a payment names the account it leaves, and only
		// the OWNER may record one paid outside them (personal money). It still
		// settles the order's debt; Keuangan books nothing for it. A shop with
		// no account yet pays without one, whoever pays.
		if creditPart > 0 {
			if _, err := lockSupplier(tx, po.SupplierID); err != nil {
				return err
			}
			bal, _, err := supplierCreditBalance(tx, po.SupplierID)
			if err != nil {
				return connect.NewError(connect.CodeInternal, err)
			}
			if creditPart > bal {
				return errPaymentCreditShort(tx, po.SupplierID, bal, creditPart)
			}
		}
		if accountID == "" && accountPart > 0 && caller.Role != common.RoleOwner {
			var active int64
			if err := tx.Model(&model.FinancialAccount{}).Where("status = ?", "ACTIVE").Count(&active).Error; err != nil {
				return connect.NewError(connect.CodeInternal, err)
			}
			if active > 0 {
				return errAccountRequired()
			}
		}
		if accountID != "" {
			var acc model.FinancialAccount
			if err := tx.Select("id, name, status").Where("id = ?", accountID).First(&acc).Error; err != nil {
				if errors.Is(err, gorm.ErrRecordNotFound) {
					return errs.NotFound("finance.account_not_found", "account", accountID, "")
				}
				return connect.NewError(connect.CodeInternal, err)
			}
			if acc.Status != "ACTIVE" {
				return errs.Archived("finance.account_archived", "account", acc.ID, acc.Name)
			}
		}
		newPaid := po.PaidAmount + req.Msg.Amount
		if err := tx.Model(po).Update("paid_amount", newPaid).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		po.PaidAmount = newPaid
		// Riwayat (before a Selesai this payment may cause).
		paidDetail := history.D{"amount": req.Msg.Amount, "account": accountNameOf(tx, accountID),
			"outside": accountID == "" && accountPart > 0, "credit": creditPart,
			"outstanding": po.OrderedTotal - po.PaidAmount - po.ReturnedAmount}
		if err := recordPO(ctx, tx, po.ID, history.POPaid, paidDetail); err != nil {
			return err
		}
		// CLOSED once every line is in and nothing is owed (settle.go).
		if _, err := closeIfSettled(tx, po); err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}

		payment := model.SupplierPayment{
			PurchaseOrderID: po.ID,
			Amount:          req.Msg.Amount,
			PaidAt:          paidAt,
			Note:            strings.TrimSpace(req.Msg.Note),
			UserID:          caller.UserID,
			CreditAmount:    creditPart,
			CreatedAt:       now,
		}
		if accountID != "" && accountPart > 0 {
			payment.AccountID = &accountID
		}
		if err := tx.Create(&payment).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if creditPart > 0 {
			payID, poID := payment.ID, po.ID
			e := model.SupplierCreditEntry{
				SupplierID: po.SupplierID, Kind: creditPayment, Amount: -creditPart, OccurredAt: paidAt,
				SupplierPaymentID: &payID, PurchaseOrderID: &poID, Note: common.Deref(po.PoNo), UserID: caller.UserID,
			}
			if err := postCredit(tx, &e); err != nil {
				return err
			}
			creditLeft = e.BalanceAfter
		} else if bal, _, err := supplierCreditBalance(tx, po.SupplierID); err == nil {
			creditLeft = bal
		}
		if _, err := events.Enqueue(tx, events.TopicSupplierPaymentRecorded, events.SupplierPaymentRecorded{
			PaymentID:       payment.ID,
			PurchaseOrderID: po.ID,
			WarehouseID:     po.WarehouseID,
			AccountID:       common.Deref(payment.AccountID),
			Amount:          accountPart,
			OccurredAt:      paidAt.Unix(),
			ActorID:         caller.UserID,
		}); err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}

		paid = po.PaidAmount
		outstanding = po.OrderedTotal - po.PaidAmount - po.ReturnedAmount
		return nil
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}

	return connect.NewResponse(&purchasingifacev1.PayPurchaseResponse{
		PurchaseOrderId: req.Msg.PurchaseOrderId,
		PaidAmount:      paid,
		Outstanding:     outstanding,
		CreditBalance:   creditLeft,
	}), nil
}
