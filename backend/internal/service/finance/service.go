// Package finance implements finance_iface.v1.FinanceService: Keuangan, the
// money the shop holds (cash boxes, bank accounts, e-wallets) and every
// movement of it. Adapted from warehouse_revamp's Financial Account: one
// append-only entry per movement with the balance after it, one locked write
// path (post), reconcile as the only adjustment, archive only at zero.
//
// Sales, refunds and supplier payments are not posted by the services that
// make them. They enqueue an event in their own transaction (internal/events)
// and this package applies it (events.go), so a failure here never blocks a
// checkout. Opening balances, transfers, capital and reconcile are posted
// directly by the RPCs (Owner only, proto-declared).
//
// One RPC per file; shared helpers in helpers.go / convert.go.
package finance

import (
	"time"

	"gorm.io/gorm"
)

const (
	typeCash    = "CASH"
	typeBank    = "BANK"
	typeEwallet = "EWALLET"

	statusActive   = "ACTIVE"
	statusArchived = "ARCHIVED"

	kindOpening         = "OPENING_BALANCE"
	kindTransfer        = "TRANSFER"
	kindCapital         = "CAPITAL"
	kindAdjustment      = "ADJUSTMENT"
	kindSale            = "SALE"
	kindSaleRefund      = "SALE_REFUND"
	kindSupplierPayment = "SUPPLIER_PAYMENT"
	kindIncome          = "INCOME"
	kindExpense         = "EXPENSE"
	kindTransferFee     = "TRANSFER_FEE"
	kindReceivable      = "RECEIVABLE"
	kindFixedAsset      = "FIXED_ASSET"
	kindTaxPayment      = "TAX_PAYMENT"
	kindSupplierRefund  = "SUPPLIER_REFUND"

	categoryIncome  = "INCOME"
	categoryExpense = "EXPENSE"

	// maxReportDays bounds GetFinanceReport (a leap year plus a day of slack).
	maxReportDays = 366

	// SubscriberName is this package's name on the event bus.
	SubscriberName = "finance"
)

type FinanceService struct {
	db  *gorm.DB
	now func() time.Time // the clock "now" and "in the future" are judged by; tests move it
}

func NewFinanceService(db *gorm.DB) *FinanceService {
	return &FinanceService{db: db, now: time.Now}
}

// SetClock replaces the service clock (tests).
func (s *FinanceService) SetClock(now func() time.Time) { s.now = now }
