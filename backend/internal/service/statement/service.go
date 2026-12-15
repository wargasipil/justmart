// Package statement implements finance_iface.v1.FinancialStatementService:
// the financial statements in the SAK EMKM format (Laporan Posisi Keuangan,
// Laporan Laba Rugi, notes/CaLK) plus Arus kas and Perubahan ekuitas, the PPh
// Final tax months and the statement settings.
//
// It is a READ layer over the shop's own records (Keuangan's ledger, sales and
// sale payments, the stock ledger at lot cost, purchase-order receipts and
// supplier payments, the fixed-asset register, tax payments). It never posts
// money: buying a fixed asset and paying tax are FinanceService RPCs that go
// through finance.post. Every flow is counted on both sides, so assets =
// liabilities + equity by construction (see compute.go).
//
// One RPC per file; shared helpers in compute.go / tax.go / settings.go.
package statement

import (
	"time"

	"gorm.io/gorm"
)

type Service struct {
	db  *gorm.DB
	now func() time.Time
}

func NewService(db *gorm.DB) *Service { return &Service{db: db, now: time.Now} }

// SetClock replaces the service clock (tests).
func (s *Service) SetClock(now func() time.Time) { s.now = now }

const (
	// maxStatementDays bounds one column (a leap year plus a day of slack).
	maxStatementDays = 367
	// maxTextLen bounds the free-text settings.
	maxTextLen = 4000
)
