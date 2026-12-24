package finance

import (
	"fmt"

	"gorm.io/gorm"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/events"
	"github.com/justmart/backend/internal/metric"
)

// FinanceAnalytic implements finance_iface.v1.FinanceAnalyticService: the finance metric (CLAUDE.md "Analytics"),
// Accounts, read straight from the Keuangan ledger (analytic_read.go). One RPC per file (analytic_metric_*.go).
//
// No report table of its own: the ledger already holds one row per movement with the day it happened, the events
// that feed it are applied by this package's own subscriber (events.go), and a range reads at most a year of it.
type FinanceAnalytic struct {
	db *gorm.DB
}

func NewFinanceAnalytic(db *gorm.DB) *FinanceAnalytic { return &FinanceAnalytic{db: db} }

// financeMetrics is what this service serves, read off its MetricData oneof. A malformed one stops the process at
// start.
var financeMetrics = metric.MustCatalog((&financeifacev1.MetricData{}).ProtoReflect().Descriptor())

// accountsMetricID is the one metric this service serves.
const accountsMetricID = "metrics/finance/accounts"

func checkServed(m *metric.Metric) error {
	if m.ID != accountsMetricID {
		return fmt.Errorf("finance analytic: nothing reads %s", m.ID)
	}
	return nil
}

// ledgerAsOf is the figures' "as of": every money event (a sale, a refund, a supplier payment) created before it has
// been posted to the ledger. Money moved by hand is posted by the RPC itself, so it is never behind.
func ledgerAsOf(db *gorm.DB) (int64, error) {
	t, err := events.FoldedUpTo(db, SubscriberName,
		events.TopicSaleCompleted, events.TopicSaleRefunded, events.TopicSupplierPaymentRecorded,
		events.TopicSupplierRefundRecorded)
	if err != nil {
		return 0, err
	}
	return t.Unix(), nil
}
