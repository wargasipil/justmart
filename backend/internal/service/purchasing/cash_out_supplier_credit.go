package purchasing

import (
	"context"
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	purchasingifacev1 "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// CashOutSupplierCredit is "Cairkan saldo" (card RT1): the supplier pays
// (part of) the credit it holds out in money. The credit goes down, the
// money comes into the account through Keuangan (supplier_refund_recorded,
// kind SUPPLIER_REFUND). Not into an archived account, not more than the
// credit, not dated in the future or inside closed books.
func (p *PurchaseReturns) CashOutSupplierCredit(
	ctx context.Context,
	req *connect.Request[purchasingifacev1.CashOutSupplierCreditRequest],
) (*connect.Response[purchasingifacev1.CashOutSupplierCreditResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	sid := strings.TrimSpace(req.Msg.SupplierId)
	if sid == "" {
		return nil, errs.Required("purchasing.supplier_required", "supplier_id")
	}
	accountID := strings.TrimSpace(req.Msg.AccountId)
	if accountID == "" {
		return nil, errs.Required("purchasing.account_required", "account_id")
	}
	if req.Msg.Amount <= 0 {
		return nil, errs.Min("purchasing.amount_invalid", "amount", 1)
	}
	now := time.Now()
	at, err := moneyMoment(req.Msg.ReceivedOn, "received_on", now)
	if err != nil {
		return nil, err
	}
	var entry model.SupplierCreditEntry
	err = p.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if _, err := lockSupplier(tx, sid); err != nil {
			return err
		}
		if err := common.RefuseClosedPeriod(tx, at); err != nil {
			return err
		}
		if err := activeAccount(tx, accountID); err != nil {
			return err
		}
		bal, _, err := supplierCreditBalance(tx, sid)
		if err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if req.Msg.Amount > bal {
			return errCreditShort(tx, sid, bal, req.Msg.Amount)
		}
		refund := model.SupplierRefund{
			SupplierID: sid, Source: refundSourceCredit, Amount: req.Msg.Amount, AccountID: accountID,
			ReceivedAt: at, Note: strings.TrimSpace(req.Msg.Note), UserID: caller.UserID,
		}
		if err := recordSupplierRefund(tx, &refund, ""); err != nil {
			return err
		}
		entry = model.SupplierCreditEntry{
			SupplierID: sid, Kind: creditCashout, Amount: -req.Msg.Amount, OccurredAt: at,
			SupplierRefundID: &refund.ID, Note: refund.Note, UserID: caller.UserID,
		}
		return postCredit(tx, &entry)
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	out, err := creditEntriesToProto(p.db.WithContext(ctx), []model.SupplierCreditEntry{entry})
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&purchasingifacev1.CashOutSupplierCreditResponse{Balance: entry.BalanceAfter, Entry: out[0]}), nil
}
