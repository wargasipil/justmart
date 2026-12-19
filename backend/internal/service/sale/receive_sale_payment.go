package sale

import (
	"context"
	"errors"
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// ReceiveSalePayment records money received on a COMPLETED credit sale
// ("Terima pembayaran"). Partial payments are fine; more than is still owed is
// sale.overpay. The money goes into account_id, or (account_id "") the
// takings account the sale's warehouse sends payment_source to; neither set
// up = recorded on the sale, not posted. Keuangan posts it as a RECEIVABLE
// entry from the sale_payment_received event written in this transaction.
//
// paid_on (0 = now) is never in the future, never before the sale, and never
// inside the closed period (Tutup buku).
func (s *SaleService) ReceiveSalePayment(
	ctx context.Context,
	req *connect.Request[posifacev1.ReceiveSalePaymentRequest],
) (*connect.Response[posifacev1.ReceiveSalePaymentResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(req.Msg.SaleId) == "" {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("sale_id required"))
	}
	if req.Msg.Amount <= 0 {
		return nil, common.TokenError(connect.CodeInvalidArgument, "sale.payment_amount_invalid")
	}
	now := time.Now()
	paidAt := now
	if req.Msg.PaidOn != 0 {
		paidAt = time.Unix(req.Msg.PaidOn, 0)
		if paidAt.After(now.Add(time.Minute)) {
			return nil, common.TokenError(connect.CodeInvalidArgument, "sale.paid_on_future")
		}
	}
	accountID := strings.TrimSpace(req.Msg.AccountId)
	source := ""
	if accountID == "" {
		if source, err = paymentSourceToString(req.Msg.PaymentSource); err != nil {
			return nil, common.TokenError(connect.CodeInvalidArgument, "sale.payment_destination_required")
		}
	}

	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var sale model.Sale
		if err := common.RowLock(tx).Where("id = ?", req.Msg.SaleId).First(&sale).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return common.TokenError(connect.CodeNotFound, "sale.not_found")
			}
			return connect.NewError(connect.CodeInternal, err)
		}
		if !sale.IsCredit || sale.Status != saleStatusCompleted {
			return common.TokenError(connect.CodeFailedPrecondition, "sale.not_credit_open")
		}
		owed := saleOutstanding(&sale)
		if owed == 0 {
			return common.TokenError(connect.CodeFailedPrecondition, "sale.already_settled")
		}
		if req.Msg.Amount > owed {
			return common.TokenError(connect.CodeFailedPrecondition, "sale.overpay")
		}
		// Judged by the shop-local day: a form sends an earlier day as its
		// midnight, so a payment on the sale's own day books at the sale's
		// moment rather than being refused.
		if sale.CompletedAt != nil && paidAt.Before(*sale.CompletedAt) {
			if localToday(paidAt) < localToday(*sale.CompletedAt) {
				return common.TokenError(connect.CodeInvalidArgument, "sale.paid_on_before_sale")
			}
			paidAt = *sale.CompletedAt
		}
		if err := common.RefuseClosedPeriod(tx, paidAt); err != nil {
			return err
		}
		if accountID != "" {
			if err := checkAccountPostable(tx, accountID); err != nil {
				return err
			}
		} else {
			acc, err := common.TakingsAccount(tx, common.Deref(sale.WarehouseID), source)
			if err != nil {
				return connect.NewError(connect.CodeInternal, err)
			}
			accountID = acc
		}

		// Buka / Tutup kasir (card R4): the drawer that took the money (any
		// warehouse's: a customer may pay at another outlet's till).
		payShift, err := common.TillShift(tx, req.Msg.ShiftId, "", false)
		if err != nil {
			return err
		}

		pay := model.SalePayment{
			SaleID:        sale.ID,
			Amount:        req.Msg.Amount,
			PaymentSource: source,
			PaidAt:        paidAt,
			Note:          strings.TrimSpace(req.Msg.Note),
			UserID:        caller.UserID,
			ShiftID:       payShift,
			CreatedAt:     now,
		}
		if accountID != "" {
			pay.AccountID = &accountID
		}
		if err := tx.Create(&pay).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if err := tx.Model(&sale).Update("settled_amount", sale.SettledAmount+req.Msg.Amount).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		return enqueueSalePaymentReceived(tx, &sale, &pay)
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}

	sale, err := s.loadFull(ctx, req.Msg.SaleId)
	if err != nil {
		return nil, err
	}
	out, err := s.fullToProto(ctx, sale)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&posifacev1.ReceiveSalePaymentResponse{Sale: out}), nil
}
