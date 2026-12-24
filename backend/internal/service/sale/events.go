package sale

import (
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	"github.com/justmart/backend/internal/events"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// enqueueSaleCompleted writes the sale_completed event for Keuangan inside the
// completing transaction. Amount is the sale total (what stays in the till:
// for cash, paid_amount also holds the change handed back), or the down
// payment for a credit sale (0 = nothing taken: Keuangan posts nothing).
//
// actorID is who pressed Bayar (Keuangan's "Oleh"; "" from the catch-up).
func enqueueSaleCompleted(tx *gorm.DB, sale *model.Sale, paymentSource string, completedAt time.Time, actorID string) error {
	var total int64
	if err := tx.Model(&model.Sale{}).Where("id = ?", sale.ID).Select("total").Scan(&total).Error; err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	if sale.IsCredit {
		total = sale.DownPayment
	}
	warehouseID := common.Deref(sale.WarehouseID)
	accountID, err := common.TakingsAccount(tx, warehouseID, paymentSource)
	if err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	ev := events.SaleCompleted{
		SaleID:        sale.ID,
		WarehouseID:   warehouseID,
		PaymentSource: paymentSource,
		AccountID:     accountID,
		Amount:        total,
		OccurredAt:    completedAt.Unix(),
		ActorID:       actorID,
	}
	// Saluran penjualan (card R9): the platform pays into the channel's
	// account and keeps its commission there.
	if common.Deref(sale.ChannelID) != "" {
		ev.AccountID = common.Deref(sale.ChannelAccountID)
		ev.ChannelName = sale.ChannelName
		ev.ChannelCommission = sale.ChannelCommission
	}
	if paymentSource == paymentSplit {
		ev.Postings = tenderPostings(sale.Tenders)
	}
	if _, err := events.Enqueue(tx, events.TopicSaleCompleted, ev); err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	return nil
}

// enqueueSaleRefunded writes the sale_refunded event (full-order refund)
// inside the refunding transaction. Only money that was received is paid
// back: the total of a sale paid at the till, out of the warehouse's takings
// account; for a credit sale the down payment out of that account and every
// received payment out of the account it came into. What was never paid is
// simply no longer owed.
func enqueueSaleRefunded(tx *gorm.DB, sale *model.Sale, refundedAt time.Time, actorID string) error {
	warehouseID := common.Deref(sale.WarehouseID)
	source := common.Deref(sale.PaymentSource)
	accountID, err := common.TakingsAccount(tx, warehouseID, source)
	if err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	amount := sale.Total
	var payments []events.SalePaymentRefunded
	if sale.IsCredit {
		amount = sale.DownPayment
		pays, err := loadSalePayments(tx, sale.ID)
		if err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		for _, p := range pays[sale.ID] {
			payments = append(payments, events.SalePaymentRefunded{
				SalePaymentID: p.ID, AccountID: common.Deref(p.AccountID), Amount: p.Amount,
			})
		}
	}
	ev := events.SaleRefunded{
		SaleID:        sale.ID,
		WarehouseID:   warehouseID,
		PaymentSource: source,
		AccountID:     accountID,
		Amount:        amount,
		OccurredAt:    refundedAt.Unix(),
		Payments:      payments,
		ActorID:       actorID,
	}
	// Saluran penjualan (card R9): paid back out of the channel's account the
	// money went into, and the commission comes back with it.
	if common.Deref(sale.ChannelID) != "" {
		ev.AccountID = common.Deref(sale.ChannelAccountID)
		ev.ChannelName = sale.ChannelName
		ev.ChannelCommission = sale.ChannelCommission
	}
	// A split bill is paid back out of the accounts its tenders went into.
	if source == paymentSplit {
		tenders, err := loadTenders(tx, sale.ID)
		if err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		ev.AccountID, ev.Amount = "", 0
		ev.Postings = tenderPostings(tenders)
	}
	if _, err := events.Enqueue(tx, events.TopicSaleRefunded, ev); err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	return nil
}

// enqueueSalePaymentReceived writes the sale_payment_received event for a
// payment on a credit sale, inside the receiving transaction.
func enqueueSalePaymentReceived(tx *gorm.DB, sale *model.Sale, p *model.SalePayment) error {
	if _, err := events.Enqueue(tx, events.TopicSalePaymentReceived, events.SalePaymentReceived{
		SalePaymentID: p.ID,
		SaleID:        sale.ID,
		WarehouseID:   common.Deref(sale.WarehouseID),
		AccountID:     common.Deref(p.AccountID),
		Amount:        p.Amount,
		OccurredAt:    p.PaidAt.Unix(),
		ActorID:       p.UserID,
	}); err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	return nil
}
