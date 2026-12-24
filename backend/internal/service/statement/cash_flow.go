package statement

import (
	"time"

	"gorm.io/gorm"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/model"
)

// cashFlowOf is the direct-method Arus kas of the money accounts over [a, b),
// grouped by ledger kind: operating (customers, suppliers, expenses, other
// income, tax, reconcile differences), investing (fixed assets) and financing
// (opening balances, capital, drawings). Transfers between accounts net out.
func cashFlowOf(db *gorm.DB, a, b time.Time) (*financeifacev1.CashFlowStatement, error) {
	cf := &financeifacev1.CashFlowStatement{}
	if err := db.Model(&model.FinancialAccountEntry{}).Select("COALESCE(SUM(amount), 0)").
		Where("occurred_at < ?", a).Scan(&cf.OpeningCash).Error; err != nil {
		return nil, err
	}
	rows, err := ledgerSums(db, a, b)
	if err != nil {
		return nil, err
	}
	var other int64 // transfers: 0 across all accounts
	for _, r := range rows {
		switch r.Kind {
		case "SALE", "RECEIVABLE":
			cf.ReceiptsFromCustomers += r.Total
		case "SALE_REFUND":
			cf.RefundsToCustomers -= r.Total
		case "SUPPLIER_PAYMENT":
			cf.PaymentsToSuppliers -= r.Total
		case "SUPPLIER_REFUND":
			cf.RefundsFromSuppliers += r.Total
		case "EXPENSE", "TRANSFER_FEE":
			cf.ExpensesPaid -= r.Total
		case "INCOME":
			cf.OtherIncome += r.Total
		case "TAX_PAYMENT":
			cf.TaxesPaid -= r.Total
		case "ADJUSTMENT":
			cf.CashDifference += r.Total
		case "FIXED_ASSET":
			if r.Total < 0 {
				cf.FixedAssetsBought -= r.Total
			} else {
				cf.FixedAssetsSold += r.Total
			}
		case "OPENING_BALANCE":
			cf.CapitalIn += r.Total
		case "CAPITAL":
			if r.Pos == 1 {
				cf.CapitalIn += r.Total
			} else {
				cf.Drawings -= r.Total
			}
		default:
			other += r.Total
		}
	}
	cf.Operating = cf.ReceiptsFromCustomers - cf.RefundsToCustomers - cf.PaymentsToSuppliers -
		cf.ExpensesPaid + cf.OtherIncome - cf.TaxesPaid + cf.CashDifference + cf.RefundsFromSuppliers + other
	cf.Investing = cf.FixedAssetsSold - cf.FixedAssetsBought
	cf.Financing = cf.CapitalIn - cf.Drawings
	cf.NetChange = cf.Operating + cf.Investing + cf.Financing
	cf.ClosingCash = cf.OpeningCash + cf.NetChange
	return cf, nil
}
