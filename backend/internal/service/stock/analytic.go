package stock

import (
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/metric"
)

// StockAnalytic implements inventory_iface.v1.StockAnalyticService: the stock metrics (CLAUDE.md "Analytics revamp"),
// Ready stock, read from the stock report tables. One RPC per file (analytic_metric_*.go).
type StockAnalytic struct {
	db *gorm.DB
}

func NewStockAnalytic(db *gorm.DB) *StockAnalytic { return &StockAnalytic{db: db} }

// stockMetrics is what this service serves, read off its MetricData oneof. A malformed one stops the process at start.
var stockMetrics = metric.MustCatalog((&inventoryifacev1.MetricData{}).ProtoReflect().Descriptor())
