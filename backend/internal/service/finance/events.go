package finance

import (
	"context"
	"log/slog"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	"github.com/justmart/backend/internal/events"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// RegisterEventHandlers subscribes Keuangan to the money events other services
// enqueue. Each handler runs inside events.Registry.Apply's transaction, which
// also claims the event, so it is applied exactly once.
func (s *FinanceService) RegisterEventHandlers(reg *events.Registry) {
	reg.Handle(SubscriberName, events.TopicSaleCompleted, s.onSaleCompleted)
	reg.Handle(SubscriberName, events.TopicSaleRefunded, s.onSaleRefunded)
	reg.Handle(SubscriberName, events.TopicSupplierPaymentRecorded, s.onSupplierPayment)
	reg.Handle(SubscriberName, events.TopicSalePaymentReceived, s.onSalePaymentReceived)
}

// onSaleCompleted posts a sale's total INTO the account its warehouse sends
// that payment source to. No account set up = nothing to post.
func (s *FinanceService) onSaleCompleted(ctx context.Context, tx *gorm.DB, ev events.Event) error {
	var p events.SaleCompleted
	if err := ev.Decode(&p); err != nil {
		return err
	}
	// A split bill (restaurant) posts one SALE entry per account its
	// tenders went to (cash to the cash account, QRIS + card summed into the
	// non-cash one).
	if len(p.Postings) > 0 {
		for _, pp := range p.Postings {
			if err := postFromEvent(tx, pp.AccountID, entryArgs{
				Kind: kindSale, Amount: pp.Amount, OccurredAt: time.Unix(p.OccurredAt, 0),
				SaleID: p.SaleID, WarehouseID: p.WarehouseID,
			}); err != nil {
				return err
			}
		}
		return nil
	}
	return postFromEvent(tx, p.AccountID, entryArgs{
		Kind: kindSale, Amount: p.Amount, OccurredAt: time.Unix(p.OccurredAt, 0),
		SaleID: p.SaleID, WarehouseID: p.WarehouseID,
	})
}

// onSaleRefunded posts the refund OUT of the account the warehouse sends that
// payment source to (as set up at refund time). A credit sale's received
// payments each go back out of the account they came into, as SALE_REFUND
// entries linked to their sale payment.
func (s *FinanceService) onSaleRefunded(ctx context.Context, tx *gorm.DB, ev events.Event) error {
	var p events.SaleRefunded
	if err := ev.Decode(&p); err != nil {
		return err
	}
	at := time.Unix(p.OccurredAt, 0)
	for _, pp := range p.Postings {
		if err := postFromEvent(tx, pp.AccountID, entryArgs{
			Kind: kindSaleRefund, Amount: -pp.Amount, OccurredAt: at,
			SaleID: p.SaleID, WarehouseID: p.WarehouseID,
		}); err != nil {
			return err
		}
	}
	if err := postFromEvent(tx, p.AccountID, entryArgs{
		Kind: kindSaleRefund, Amount: -p.Amount, OccurredAt: at,
		SaleID: p.SaleID, WarehouseID: p.WarehouseID,
	}); err != nil {
		return err
	}
	for _, pay := range p.Payments {
		if err := postFromEvent(tx, pay.AccountID, entryArgs{
			Kind: kindSaleRefund, Amount: -pay.Amount, OccurredAt: at,
			SaleID: p.SaleID, SalePaymentID: pay.SalePaymentID, WarehouseID: p.WarehouseID,
		}); err != nil {
			return err
		}
	}
	return nil
}

// onSalePaymentReceived posts money received on a credit sale INTO the
// account it was paid into (a RECEIVABLE entry).
func (s *FinanceService) onSalePaymentReceived(ctx context.Context, tx *gorm.DB, ev events.Event) error {
	var p events.SalePaymentReceived
	if err := ev.Decode(&p); err != nil {
		return err
	}
	return postFromEvent(tx, p.AccountID, entryArgs{
		Kind: kindReceivable, Amount: p.Amount, OccurredAt: time.Unix(p.OccurredAt, 0),
		SaleID: p.SaleID, SalePaymentID: p.SalePaymentID, WarehouseID: p.WarehouseID,
	})
}

// onSupplierPayment posts a purchase-order payment OUT of the paying account.
func (s *FinanceService) onSupplierPayment(ctx context.Context, tx *gorm.DB, ev events.Event) error {
	var p events.SupplierPaymentRecorded
	if err := ev.Decode(&p); err != nil {
		return err
	}
	return postFromEvent(tx, p.AccountID, entryArgs{
		Kind: kindSupplierPayment, Amount: -p.Amount, OccurredAt: time.Unix(p.OccurredAt, 0),
		SupplierPaymentID: p.PaymentID, WarehouseID: p.WarehouseID,
	})
}

// postFromEvent posts an event's entry. It posts nothing when there is no
// account or no money, or when the same source document already has an entry
// of this kind (a second guard behind the event claim). Archived accounts
// still receive event entries: the money moved regardless.
//
// An entry dated inside the closed period (Tutup buku) books on the first
// open day instead, keeping its real date in original_occurred_at: the money
// still has to land, and a closed period must not change.
func postFromEvent(tx *gorm.DB, accountID string, a entryArgs) error {
	if accountID == "" || a.Amount == 0 {
		return nil
	}
	q := tx.Model(&model.FinancialAccountEntry{}).Where("kind = ?", a.Kind)
	switch {
	case a.SalePaymentID != "":
		q = q.Where("sale_payment_id = ?", a.SalePaymentID)
	case a.SaleID != "":
		// Per account: a split bill posts one entry per account it was
		// paid into; any other sale has one account, so this is the same
		// "once per sale" it always was.
		q = q.Where("sale_id = ? AND sale_payment_id IS NULL AND account_id = ?", a.SaleID, accountID)
	case a.SupplierPaymentID != "":
		q = q.Where("supplier_payment_id = ?", a.SupplierPaymentID)
	}
	var n int64
	if err := q.Count(&n).Error; err != nil {
		return err
	}
	if n > 0 {
		return nil
	}
	acc, err := lockAccount(tx, accountID)
	if connect.CodeOf(err) == connect.CodeNotFound {
		// Accounts are never deleted, so this is a hand-edited database:
		// log it rather than retry forever.
		slog.Error("finance: event names an account that does not exist; nothing posted",
			"account_id", accountID, "kind", a.Kind)
		return nil
	}
	if err != nil {
		return err
	}
	openFrom, err := common.BooksOpenFrom(tx)
	if err != nil {
		return err
	}
	if !openFrom.IsZero() && a.OccurredAt.Before(openFrom) {
		orig := a.OccurredAt
		a.OriginalOccurredAt = &orig
		a.OccurredAt = openFrom
	}
	_, err = post(tx, acc, a)
	return err
}
