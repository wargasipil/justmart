package purchasing

import (
	"context"
	"errors"
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	purchasingifacev1 "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/events"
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
func (p *PurchasePayments) PayPurchase(
	ctx context.Context,
	req *connect.Request[purchasingifacev1.PayPurchaseRequest],
) (*connect.Response[purchasingifacev1.PayPurchaseResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	if req.Msg.PurchaseOrderId == "" {
		return nil, common.TokenError(connect.CodeInvalidArgument, "purchasing.po_required")
	}
	if req.Msg.Amount <= 0 {
		return nil, common.TokenError(connect.CodeInvalidArgument, "purchasing.amount_invalid")
	}
	now := time.Now()
	paidAt := now
	if req.Msg.PaidOn != 0 {
		paidAt = time.Unix(req.Msg.PaidOn, 0)
		if paidAt.After(now.Add(time.Minute)) {
			return nil, common.TokenError(connect.CodeInvalidArgument, "purchasing.paid_on_future")
		}
	}
	accountID := strings.TrimSpace(req.Msg.AccountId)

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
			return common.TokenError(connect.CodeFailedPrecondition, "purchasing.po_voided")
		}
		if req.Msg.Amount > po.OrderedTotal-po.PaidAmount-po.ReturnedAmount {
			return common.TokenError(connect.CodeFailedPrecondition, "purchasing.overpay")
		}
		// "Di luar akun" (San, 2026-12-15): once the shop keeps any active
		// Kas & bank account, a payment names the account it leaves, and only
		// the OWNER may record one paid outside them (personal money). It still
		// settles the order's debt; Keuangan books nothing for it. A shop with
		// no account yet pays without one, whoever pays.
		if accountID == "" && caller.Role != common.RoleOwner {
			var active int64
			if err := tx.Model(&model.FinancialAccount{}).Where("status = ?", "ACTIVE").Count(&active).Error; err != nil {
				return connect.NewError(connect.CodeInternal, err)
			}
			if active > 0 {
				return common.TokenError(connect.CodeFailedPrecondition, "purchasing.account_required")
			}
		}
		if accountID != "" {
			var acc model.FinancialAccount
			if err := tx.Select("id, status").Where("id = ?", accountID).First(&acc).Error; err != nil {
				if errors.Is(err, gorm.ErrRecordNotFound) {
					return common.TokenError(connect.CodeNotFound, "finance.account_not_found")
				}
				return connect.NewError(connect.CodeInternal, err)
			}
			if acc.Status != "ACTIVE" {
				return common.TokenError(connect.CodeFailedPrecondition, "finance.account_archived")
			}
		}
		newPaid := po.PaidAmount + req.Msg.Amount
		if err := tx.Model(po).Update("paid_amount", newPaid).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		po.PaidAmount = newPaid
		// CLOSED auto-transition if fully paid and fully received.
		if err := maybeCloseIfPaid(tx, po); err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}

		payment := model.SupplierPayment{
			PurchaseOrderID: po.ID,
			Amount:          req.Msg.Amount,
			PaidAt:          paidAt,
			Note:            strings.TrimSpace(req.Msg.Note),
			UserID:          caller.UserID,
			CreatedAt:       now,
		}
		if accountID != "" {
			payment.AccountID = &accountID
		}
		if err := tx.Create(&payment).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if _, err := events.Enqueue(tx, events.TopicSupplierPaymentRecorded, events.SupplierPaymentRecorded{
			PaymentID:       payment.ID,
			PurchaseOrderID: po.ID,
			WarehouseID:     po.WarehouseID,
			AccountID:       accountID,
			Amount:          payment.Amount,
			OccurredAt:      paidAt.Unix(),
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
	}), nil
}
