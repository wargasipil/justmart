package sale

import (
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/metric"
)

// SaleAnalytic implements pos_iface.v1.SaleAnalyticService: the sale metrics (CLAUDE.md "Analytics revamp"), Sales,
// Product sales and Refunds, read from the sale report tables. One RPC per file (analytic_metric_*.go).
type SaleAnalytic struct {
	db *gorm.DB
}

func NewSaleAnalytic(db *gorm.DB) *SaleAnalytic { return &SaleAnalytic{db: db} }

// saleMetrics is what this service serves, read off its MetricData oneof. A malformed one stops the process at start.
var saleMetrics = metric.MustCatalog((&posifacev1.MetricData{}).ProtoReflect().Descriptor())
