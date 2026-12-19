// Package restoreport implements pos_iface.v1.RestoReportService (card R10;
// mockups resto_dash_1 "Dasbor" and resto_ana_1 "Analitik"): a restaurant's
// owner dashboard and its Analitik tabs (per menu, category, hour, order type,
// ojol channel, waiter). Restaurant only (business/gate.go); OWNER +
// PHARMACIST in the proto.
//
// The figures are read live from the operational tables of the active
// warehouse, like Keuangan's Accounts metric: a restaurant's range is small
// (orders x dishes of at most 366 days) and every figure it needs (order type,
// table, waiter, channel commission, the recipe's ingredient draws) is
// already on the sale, its lines and their stock movements. facts.go loads
// them once per request; figures.go folds them into rows.
//
// One RPC per file.
package restoreport

import (
	"gorm.io/gorm"
)

type RestoReportService struct {
	db *gorm.DB
}

func NewRestoReportService(db *gorm.DB) *RestoReportService {
	return &RestoReportService{db: db}
}
