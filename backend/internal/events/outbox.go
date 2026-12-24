// Package events is JustMart's in-process event bus: a transactional outbox in
// the database, relayed to an embedded san_message broker, read back by pull
// subscribers that apply each event exactly once.
//
//	service tx ── Enqueue ──▶ event_outbox ── relay ──▶ broker topic ── pull ──▶ Apply
//	                                  ▲                                          │
//	                                  └──── republish while not done ◀───────────┘
//
// The outbox row is the source of truth. An event is written in the SAME
// transaction as the change it announces, so a sale can never commit without
// its event or the other way round. The broker only carries the outbox id;
// Apply reads the row itself, claims (outbox_id, subscriber) in event_consumed
// and runs the handler in one transaction, so a redelivered or republished
// event is applied once. Until every subscriber of the topic has applied a row
// (done_at), the relay republishes it, so an event the broker loses (it fsyncs
// once a second) or skips (after MaxAttempts) is not lost.
//
// This package imports no service package; services import it.
package events

import (
	"encoding/json"
	"fmt"
	"time"

	"gorm.io/gorm"
)

// Topics. san_message keys allow letters, digits, - and _ only.
const (
	TopicSaleCompleted           = "sale_completed"
	TopicSaleRefunded            = "sale_refunded"
	TopicSupplierPaymentRecorded = "supplier_payment_recorded"
	TopicSalePaymentReceived     = "sale_payment_received"
	// Money a supplier paid back (card RT1): Uang kembali on a return, Cairkan saldo.
	TopicSupplierRefundRecorded = "supplier_refund_recorded"

	// Buka / Tutup kasir (card R4): a shift's kas masuk / keluar and its
	// close (the cash difference), posted by Keuangan.
	TopicShiftCashMoved = "shift_cash_moved"
	TopicShiftClosed    = "shift_closed"

	// Analytics (CLAUDE.md "Analytics revamp"): changes the report tables fold.
	TopicStockMoved           = "stock_moved"
	TopicPurchaseOrderChanged = "purchase_order_changed"
	TopicBatchCostChanged     = "batch_cost_changed"
)

// Outbox is one event_outbox row.
type Outbox struct {
	ID           int64     `gorm:"primaryKey;autoIncrement"`
	Topic        string    `gorm:"not null"`
	Payload      string    `gorm:"not null"`
	CreatedAt    time.Time `gorm:"not null"`
	PublishedAt  *time.Time
	PublishCount int `gorm:"not null;default:0"`
	DoneAt       *time.Time
}

func (Outbox) TableName() string { return "event_outbox" }

// Consumed is one event_consumed row: subscriber has applied outbox row.
type Consumed struct {
	OutboxID   int64     `gorm:"primaryKey;column:outbox_id"`
	Subscriber string    `gorm:"primaryKey"`
	ConsumedAt time.Time `gorm:"not null;column:consumed_at"`
}

func (Consumed) TableName() string { return "event_consumed" }

// kick wakes the relay early; Enqueue sends on it without blocking. The relay
// also polls, so a kick that arrives before the transaction commits (and finds
// nothing yet) costs at most one poll interval.
var kick = make(chan struct{}, 1)

// Enqueue writes an event for topic in tx, the caller's transaction. payload
// is stored as JSON. It returns the outbox id.
func Enqueue(tx *gorm.DB, topic string, payload any) (int64, error) {
	b, err := json.Marshal(payload)
	if err != nil {
		return 0, fmt.Errorf("events: encode %s: %w", topic, err)
	}
	row := Outbox{Topic: topic, Payload: string(b), CreatedAt: time.Now()}
	if err := tx.Create(&row).Error; err != nil {
		return 0, fmt.Errorf("events: enqueue %s: %w", topic, err)
	}
	select {
	case kick <- struct{}{}:
	default:
	}
	return row.ID, nil
}

// SaleCompleted is published by CompleteSale. AccountID is the account the
// sale's warehouse sends that payment source to, resolved when the sale
// completed ("" = not set up: the sale posts nothing).
type SaleCompleted struct {
	SaleID        string `json:"sale_id"`
	WarehouseID   string `json:"warehouse_id"`
	PaymentSource string `json:"payment_source"` // CASH | NON_CASH
	AccountID     string `json:"account_id"`
	Amount        int64  `json:"amount"`      // sale total, whole rupiah
	OccurredAt    int64  `json:"occurred_at"` // completed_at, unix seconds
	// Split payment (restaurant, card R3): the money per Keuangan account
	// (payment_source SPLIT). When set, AccountID/Amount are not posted.
	Postings []AccountAmount `json:"postings,omitempty"`
	// Saluran penjualan (card R9): an ojol order paid by its platform into
	// AccountID (the channel's wallet), which keeps ChannelCommission of it:
	// posted there as an expense "Komisi ojol".
	ChannelName       string `json:"channel_name,omitempty"`
	ChannelCommission int64  `json:"channel_commission,omitempty"`
	// Who pressed the button (card HS1: the "Oleh" of the Keuangan entry).
	// "" = an event written before v2.1.0, or a catch-up (no one).
	ActorID string `json:"actor_id,omitempty"`
}

// AccountAmount is money for one Keuangan account (a split bill's tenders
// summed per account).
type AccountAmount struct {
	AccountID string `json:"account_id"`
	Amount    int64  `json:"amount"`
}

// SaleRefunded is published by RefundSale. Same account rule as SaleCompleted,
// resolved at refund time. Amount is the money paid back out of that account:
// the total for a sale paid at the till, the down payment for a credit sale.
// A credit sale's later payments go back out of the accounts they came into
// (Payments); what was never paid is simply no longer owed.
type SaleRefunded struct {
	SaleID        string                `json:"sale_id"`
	WarehouseID   string                `json:"warehouse_id"`
	PaymentSource string                `json:"payment_source"`
	AccountID     string                `json:"account_id"`
	Amount        int64                 `json:"amount"`      // paid back from AccountID (positive)
	OccurredAt    int64                 `json:"occurred_at"` // refunded_at
	Payments      []SalePaymentRefunded `json:"payments,omitempty"`
	// Split payment: paid back out of the accounts the tenders went into
	// (positive amounts). When set, AccountID/Amount are not posted.
	Postings []AccountAmount `json:"postings,omitempty"`
	// Saluran penjualan (card R9): the refunded ojol order's commission comes
	// back into AccountID (the expense is reversed).
	ChannelName       string `json:"channel_name,omitempty"`
	ChannelCommission int64  `json:"channel_commission,omitempty"`
	// Who pressed the button (card HS1: the "Oleh" of the Keuangan entry).
	// "" = an event written before v2.1.0, or a catch-up (no one).
	ActorID string `json:"actor_id,omitempty"`
}

// SalePaymentRefunded is one received credit-sale payment paid back by a refund.
type SalePaymentRefunded struct {
	SalePaymentID string `json:"sale_payment_id"`
	AccountID     string `json:"account_id"` // "" = it was never posted: nothing to pay back from an account
	Amount        int64  `json:"amount"`
}

// SalePaymentReceived is published by ReceiveSalePayment (money received on a
// credit sale). AccountID "" = recorded on the sale, not posted.
type SalePaymentReceived struct {
	SalePaymentID string `json:"sale_payment_id"`
	SaleID        string `json:"sale_id"`
	WarehouseID   string `json:"warehouse_id"`
	AccountID     string `json:"account_id"`
	Amount        int64  `json:"amount"`
	OccurredAt    int64  `json:"occurred_at"` // paid_at
	// Who pressed the button (card HS1: the "Oleh" of the Keuangan entry).
	// "" = an event written before v2.1.0, or a catch-up (no one).
	ActorID string `json:"actor_id,omitempty"`
}

// SupplierPaymentRecorded is published by PayPurchase.
type SupplierPaymentRecorded struct {
	PaymentID       string `json:"payment_id"`
	PurchaseOrderID string `json:"purchase_order_id"`
	WarehouseID     string `json:"warehouse_id"`
	AccountID       string `json:"account_id"` // "" = paid outside the accounts
	Amount          int64  `json:"amount"`
	OccurredAt      int64  `json:"occurred_at"` // paid_at
	// Who pressed the button (card HS1: the "Oleh" of the Keuangan entry).
	// "" = an event written before v2.1.0, or a catch-up (no one).
	ActorID string `json:"actor_id,omitempty"`
}

// SupplierRefundRecorded is published by SettleSupplierReturn (Uang kembali)
// and CashOutSupplierCredit (Cairkan saldo): money in to AccountID.
type SupplierRefundRecorded struct {
	RefundID    string `json:"refund_id"`
	SupplierID  string `json:"supplier_id"`
	AccountID   string `json:"account_id"`
	WarehouseID string `json:"warehouse_id"` // the return's warehouse; "" for a cash-out
	Amount      int64  `json:"amount"`
	Source      string `json:"source"` // RETURN | CREDIT
	OccurredAt  int64  `json:"occurred_at"`
	// Who pressed the button (card HS1: the "Oleh" of the Keuangan entry).
	// "" = an event written before v2.1.0, or a catch-up (no one).
	ActorID string `json:"actor_id,omitempty"`
}

// StockMoved is published for every stock_movements row written or deleted (model.StockMovement's AfterCreate hook;
// purchasing.CancelReceipt for the one delete). The stock report recomputes the cell of that warehouse, lot and local
// day from the ledger, so the payload only names the cell.
type StockMoved struct {
	WarehouseID string `json:"warehouse_id"`
	BatchID     string `json:"batch_id"`
	OccurredAt  int64  `json:"occurred_at"` // the movement's created_at, unix seconds
}

// PurchaseOrderChanged is published by every write that can change what a purchase order still has on its way:
// create, edit, send, void, receive, cancel a receipt, return, close.
type PurchaseOrderChanged struct {
	PurchaseOrderID string `json:"purchase_order_id"`
}

// BatchCostChanged is published by UpdateBatch when a lot's cost price is corrected: the cost of every sale of it
// changes with it.
type BatchCostChanged struct {
	BatchID string `json:"batch_id"`
}
