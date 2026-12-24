package statement

import (
	"sort"
	"time"

	"gorm.io/gorm"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// How every record lands on both sides (assets = liabilities + equity):
//
//	ledger OPENING_BALANCE / CAPITAL in   cash +      modal +
//	ledger CAPITAL out                     cash -      prive +
//	ledger INCOME / EXPENSE / TRANSFER_FEE cash ±      profit ±      (reversals net out)
//	ledger ADJUSTMENT (reconcile)          cash ±      profit ±      (selisih kas)
//	ledger TRANSFER                        0 across accounts
//	sale completed (revenue = total)       cash + (total, or the down payment) and piutang + (the rest); profit +
//	sale payment received                  cash +      piutang -
//	sale refunded (on its own day)         cash - (what was received), piutang - (the rest); profit -
//	stock SALE / RETURN at lot cost        persediaan ∓   profit ∓ (HPP)
//	stock ADJUSTMENT / WRITE_OFF           persediaan ±   profit ± (selisih persediaan)
//	stock PURCHASE from a PO receipt       persediaan +   utang usaha +
//	stock PURCHASE_RETURN                  persediaan -   utang usaha -
//	stock PURCHASE entered by hand         persediaan +   modal + (goods the owner put in)
//	supplier return sent (card RT1)        persediaan -   piutang pemasok + (the lots' cost, until settled)
//	supplier return line settled           piutang pemasok - (that cost); persediaan + (replacement lot),
//	                                       cash + (Uang kembali) | saldo pemasok + | utang usaha - (Potong tagihan);
//	                                       profit - (Kerugian retur: the rest)
//	supplier credit used on a payment      saldo pemasok - utang usaha -
//	Cairkan saldo                          cash +      saldo pemasok -
//	(the legacy returns, before 00085: the untagged PURCHASE_RETURN row above)
//	supplier payment                       cash -      utang usaha - (per PO; overpaid = uang muka)
//	fixed asset bought from an account     cash -      aset tetap +
//	fixed asset paid by the owner          aset tetap + modal +
//	depreciation                           aset tetap - profit -
//	fixed asset disposed of                cash + (money received), aset tetap - (book value); profit ± the difference
//	PPh Final accrued                      utang pajak + profit -
//	tax payment                            cash -      utang pajak -
//
// Sale takings and supplier payments that never reached a Keuangan account
// (no takings account set, a supplier paid outside the accounts, an event not
// applied yet) are counted as "cash outside the accounts", so the money is
// neither lost nor invented.

var allTime time.Time // the zero time: "from the beginning"

func rangeQ(q *gorm.DB, col string, a, b time.Time) *gorm.DB {
	if !a.IsZero() {
		q = q.Where(col+" >= ?", a)
	}
	return q.Where(col+" < ?", b)
}

// ---- the ledger ----

type ledgerRow struct {
	Kind       string
	CategoryID *string
	Pos        int // 1 = the original movement was money in (a reversal counts with its original)
	Total      int64
}

func ledgerSums(db *gorm.DB, a, b time.Time) ([]ledgerRow, error) {
	pos := "CASE WHEN (reversal_of IS NULL AND amount > 0) OR (reversal_of IS NOT NULL AND amount < 0) THEN 1 ELSE 0 END"
	var rows []ledgerRow
	err := rangeQ(db.Model(&model.FinancialAccountEntry{}), "occurred_at", a, b).
		Select("kind, category_id, " + pos + " AS pos, COALESCE(SUM(amount), 0) AS total").
		Group("kind, category_id, " + pos).Scan(&rows).Error
	return rows, err
}

func categoryNames(db *gorm.DB) (map[string]string, error) {
	var cats []model.FinanceCategory
	if err := db.Select("id, name").Find(&cats).Error; err != nil {
		return nil, err
	}
	out := make(map[string]string, len(cats))
	for _, c := range cats {
		out[c.ID] = c.Name
	}
	return out, nil
}

// ---- stock at lot cost ----

type stockRow struct {
	Type    string
	Receipt int // 1 = the lot came from a PO receipt
	Up      int // 1 = qty > 0
	Total   int64
}

const receiptLots = "(SELECT DISTINCT batch_id FROM purchase_receipt_items WHERE batch_id IS NOT NULL)"

func stockSums(db *gorm.DB, a, b time.Time) ([]stockRow, error) {
	var rows []stockRow
	q := db.Table("stock_movements sm").
		Joins("JOIN batches b ON b.id = sm.batch_id").
		Joins("LEFT JOIN " + receiptLots + " pri ON pri.batch_id = sm.batch_id")
	q = rangeQ(q, "sm.created_at", a, b)
	// A supplier return's movements (card RT1: goods sent back, replacement
	// received) are their own type: their other side is the supplier.
	typ := "CASE WHEN sm.purchase_return_item_id IS NOT NULL THEN '" + supplierReturnType + "' ELSE sm.type END"
	err := q.Select(typ + " AS type, CASE WHEN pri.batch_id IS NOT NULL THEN 1 ELSE 0 END AS receipt, " +
		"CASE WHEN sm.qty > 0 THEN 1 ELSE 0 END AS up, COALESCE(SUM(sm.qty * b.cost_price), 0) AS total").
		Group(typ + ", CASE WHEN pri.batch_id IS NOT NULL THEN 1 ELSE 0 END, CASE WHEN sm.qty > 0 THEN 1 ELSE 0 END").
		Scan(&rows).Error
	return rows, err
}

// ---- fixed assets ----

func loadAssets(db *gorm.DB) ([]model.FixedAsset, error) {
	var out []model.FixedAsset
	err := db.Order("purchase_date, id").Find(&out).Error
	return out, err
}

// ---- profit and loss ----

// profitOf computes the Laba rugi over [a, b) (a zero = from the beginning).
func profitOf(db *gorm.DB, rule TaxRule, assets []model.FixedAsset, cats map[string]string, a, b time.Time) (*financeifacev1.IncomeStatement, error) {
	is := &financeifacev1.IncomeStatement{}

	// Revenue: sales completed in the range (refunded later or not), and the
	// refunds made in it.
	var sold struct{ Total, Fees, ServiceCharge int64 }
	if err := rangeQ(db.Model(&model.Sale{}), "completed_at", a, b).
		Where("status IN ?", []string{"COMPLETED", "REFUNDED"}).
		Select("COALESCE(SUM(total), 0) AS total, COALESCE(SUM(biaya_jasa), 0) AS fees, COALESCE(SUM(service_charge), 0) AS service_charge").Scan(&sold).Error; err != nil {
		return nil, err
	}
	var refunded int64
	if err := rangeQ(db.Model(&model.Sale{}), "refunded_at", a, b).Where("status = ?", "REFUNDED").
		Select("COALESCE(SUM(total), 0)").Scan(&refunded).Error; err != nil {
		return nil, err
	}
	// The restaurant service charge ("Pendapatan servis", card R3) is the
	// shop's own income on its own line, not part of goods sales.
	is.GoodsSales = sold.Total - sold.Fees - sold.ServiceCharge
	is.ServiceFees = sold.Fees
	is.ServiceCharges = sold.ServiceCharge
	is.SalesReturns = refunded
	is.NetRevenue = is.GoodsSales + is.ServiceFees + is.ServiceCharges - is.SalesReturns

	stock, err := stockSums(db, a, b)
	if err != nil {
		return nil, err
	}
	for _, r := range stock {
		switch r.Type {
		case "SALE", "RETURN":
			is.Cogs -= r.Total
		case "PURCHASE", "PURCHASE_RETURN", "TRANSFER_IN", "TRANSFER_OUT", supplierReturnType:
			// balance-sheet only
		default: // ADJUSTMENT, WRITE_OFF and anything else that changes stock
			if r.Up == 1 {
				is.InventoryGain += r.Total
			} else {
				is.InventoryLoss -= r.Total
			}
		}
	}
	is.GrossProfit = is.NetRevenue - is.Cogs

	// Kerugian retur: supplier-return lines settled in the range.
	if is.ReturnLosses, err = returnLosses(db, a, b); err != nil {
		return nil, err
	}

	ledger, err := ledgerSums(db, a, b)
	if err != nil {
		return nil, err
	}
	expense := map[string]int64{}
	income := map[string]int64{}
	for _, r := range ledger {
		cat := common.Deref(r.CategoryID)
		switch r.Kind {
		case "EXPENSE":
			expense[cat] -= r.Total
		case "INCOME":
			income[cat] += r.Total
		case "TRANSFER_FEE":
			is.TransferFees -= r.Total
		case "ADJUSTMENT":
			is.CashDifference += r.Total
		}
	}
	is.Expenses = categoryList(expense, cats)
	is.OtherIncome = categoryList(income, cats)

	for i := range assets {
		d := ScheduleOf(&assets[i])
		is.Depreciation += d.ExpenseIn(a, b)
		if !d.Disposed.IsZero() && !d.Disposed.Before(a) && d.Disposed.Before(b) && !d.Purchase.After(d.Disposed) {
			is.AssetDisposalGain += assets[i].DisposalAmount - (d.Cost - d.AccumulatedAt(d.Disposed))
		}
	}

	var expTotal int64
	for _, e := range is.Expenses {
		expTotal += e.Amount
	}
	is.TotalOperatingExpenses = expTotal + is.TransferFees + is.InventoryLoss + is.Depreciation + is.ReturnLosses
	is.OperatingProfit = is.GrossProfit - is.TotalOperatingExpenses
	var incTotal int64
	for _, e := range is.OtherIncome {
		incTotal += e.Amount
	}
	is.TotalOther = incTotal + is.InventoryGain + is.CashDifference + is.AssetDisposalGain
	is.ProfitBeforeTax = is.OperatingProfit + is.TotalOther

	taxB, err := accruedTax(db, rule, b)
	if err != nil {
		return nil, err
	}
	var taxA int64
	if !a.IsZero() {
		if taxA, err = accruedTax(db, rule, a); err != nil {
			return nil, err
		}
	}
	is.IncomeTax = taxB - taxA
	is.NetProfit = is.ProfitBeforeTax - is.IncomeTax
	return is, nil
}

func categoryList(m map[string]int64, names map[string]string) []*financeifacev1.CategoryAmount {
	out := make([]*financeifacev1.CategoryAmount, 0, len(m))
	for id, v := range m {
		if v == 0 {
			continue
		}
		out = append(out, &financeifacev1.CategoryAmount{CategoryId: id, Name: names[id], Amount: v})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Name != out[j].Name {
			return out[i].Name < out[j].Name
		}
		return out[i].CategoryId < out[j].CategoryId
	})
	return out
}

// ---- position ----

// position is the balance sheet as of t (exclusive) without the profit split,
// plus the notes' breakdowns.
type position struct {
	bs    *financeifacev1.BalanceSheet
	notes *financeifacev1.StatementNotes
}

func positionAt(db *gorm.DB, rule TaxRule, assets []model.FixedAsset, t time.Time) (*position, error) {
	bs := &financeifacev1.BalanceSheet{}
	notes := &financeifacev1.StatementNotes{}

	// Cash per account.
	var cash []struct {
		AccountID string
		Total     int64
	}
	if err := db.Model(&model.FinancialAccountEntry{}).Select("account_id, COALESCE(SUM(amount), 0) AS total").
		Where("occurred_at < ?", t).Group("account_id").Scan(&cash).Error; err != nil {
		return nil, err
	}
	var accts []model.FinancialAccount
	if err := db.Order("name, id").Find(&accts).Error; err != nil {
		return nil, err
	}
	bal := map[string]int64{}
	for _, c := range cash {
		bal[c.AccountID] = c.Total
	}
	for _, a := range accts {
		v := bal[a.ID]
		if a.Status != "ACTIVE" && v == 0 {
			continue
		}
		if a.CreatedAt.After(t) && v == 0 {
			continue
		}
		bs.Cash = append(bs.Cash, &financeifacev1.AccountBalance{AccountId: a.ID, Name: a.Name,
			Type: accountType(a.Type), Status: accountStatus(a.Status), Balance: v})
		bs.TotalCash += v
	}

	// Cash outside the accounts: sale money and supplier payments the ledger
	// does not (yet) hold.
	outside, err := cashOutside(db, t)
	if err != nil {
		return nil, err
	}
	bs.CashOutside = outside
	bs.TotalCash += outside

	// Receivables per customer.
	recv, err := receivablesAt(db, t)
	if err != nil {
		return nil, err
	}
	notes.ReceivablesByCustomer = recv
	for _, r := range recv {
		bs.Receivables += r.Amount
	}

	// Inventory per warehouse, at lot cost.
	var inv []struct {
		WarehouseID string
		Total       int64
	}
	if err := db.Table("stock_movements sm").Joins("JOIN batches b ON b.id = sm.batch_id").
		Where("sm.created_at < ?", t).
		Select("sm.warehouse_id AS warehouse_id, COALESCE(SUM(sm.qty * b.cost_price), 0) AS total").
		Group("sm.warehouse_id").Scan(&inv).Error; err != nil {
		return nil, err
	}
	whNames, err := warehouseNames(db)
	if err != nil {
		return nil, err
	}
	for _, w := range inv {
		if w.Total == 0 {
			continue
		}
		notes.InventoryByWarehouse = append(notes.InventoryByWarehouse,
			&financeifacev1.PartyAmount{Id: w.WarehouseID, Name: whNames[w.WarehouseID], Amount: w.Total})
		bs.Inventory += w.Total
	}
	sortParties(notes.InventoryByWarehouse)

	// Supplier debt and advances, netted per purchase order.
	pay, adv, err := payablesAt(db, t)
	if err != nil {
		return nil, err
	}
	notes.PayablesBySupplier, notes.AdvancesBySupplier = pay, adv
	for _, p := range pay {
		bs.Payables += p.Amount
	}
	for _, p := range adv {
		bs.SupplierAdvances += p.Amount
	}
	// What suppliers owe the shop (card RT1).
	sup, err := supplierReceivablesAt(db, t)
	if err != nil {
		return nil, err
	}
	notes.SupplierReceivablesBySupplier = sup.bySupplier
	bs.ReturnsInTransit, bs.SupplierCredit = sup.inTransit, sup.credit
	bs.SupplierReceivables = sup.inTransit + sup.credit
	bs.TotalCurrentAssets = bs.TotalCash + bs.Receivables + bs.Inventory + bs.SupplierAdvances + bs.SupplierReceivables

	// Fixed assets per category; owner-paid ones are capital.
	groups := map[string]*financeifacev1.FixedAssetGroup{}
	for i := range assets {
		a := &assets[i]
		d := ScheduleOf(a)
		if a.AccountID == nil && d.Purchase.Before(t) {
			notes.CapitalAssets += a.Cost
		}
		if !d.InUseAt(t) {
			continue
		}
		g, ok := groups[a.Category]
		if !ok {
			g = &financeifacev1.FixedAssetGroup{Category: a.Category}
			groups[a.Category] = g
		}
		acc := d.AccumulatedAt(t)
		g.Cost += a.Cost
		g.AccumulatedDepreciation += acc
		g.BookValue += a.Cost - acc
		g.Count++
		bs.FixedAssetsCost += a.Cost
		bs.AccumulatedDepreciation += acc
	}
	for _, g := range groups {
		notes.FixedAssets = append(notes.FixedAssets, g)
	}
	sort.Slice(notes.FixedAssets, func(i, j int) bool { return notes.FixedAssets[i].Category < notes.FixedAssets[j].Category })
	bs.TotalFixedAssets = bs.FixedAssetsCost - bs.AccumulatedDepreciation
	bs.TotalAssets = bs.TotalCurrentAssets + bs.TotalFixedAssets

	// Tax payable.
	accrued, err := accruedTax(db, rule, t)
	if err != nil {
		return nil, err
	}
	paid, err := taxPaid(db, t)
	if err != nil {
		return nil, err
	}
	bs.TaxPayable = accrued - paid
	bs.TotalLiabilities = bs.Payables + bs.TaxPayable

	// Capital and drawings: the ledger, hand-entered stock, owner-paid assets.
	ledger, err := ledgerSums(db, allTime, t)
	if err != nil {
		return nil, err
	}
	for _, r := range ledger {
		switch {
		case r.Kind == "OPENING_BALANCE":
			notes.CapitalOpeningBalances += r.Total
		case r.Kind == "CAPITAL" && r.Pos == 1:
			notes.CapitalIn += r.Total
		case r.Kind == "CAPITAL":
			bs.Drawings -= r.Total
		}
	}
	stock, err := stockSums(db, allTime, t)
	if err != nil {
		return nil, err
	}
	for _, r := range stock {
		if r.Type == "PURCHASE" && r.Receipt == 0 {
			notes.CapitalGoods += r.Total
		}
	}
	bs.Capital = notes.CapitalOpeningBalances + notes.CapitalIn + notes.CapitalGoods + notes.CapitalAssets
	return &position{bs: bs, notes: notes}, nil
}

// cashOutside is the sale money and supplier payments the shop's records say
// moved before t, minus what the ledger posted for them.
func cashOutside(db *gorm.DB, t time.Time) (int64, error) {
	taken := "CASE WHEN is_credit THEN down_payment ELSE total END"
	var completed, refunded, payments, refundedPayments int64
	if err := db.Model(&model.Sale{}).Select("COALESCE(SUM("+taken+"), 0)").
		Where("completed_at < ? AND status IN ?", t, []string{"COMPLETED", "REFUNDED"}).Scan(&completed).Error; err != nil {
		return 0, err
	}
	if err := db.Model(&model.Sale{}).Select("COALESCE(SUM("+taken+"), 0)").
		Where("refunded_at < ? AND status = ?", t, "REFUNDED").Scan(&refunded).Error; err != nil {
		return 0, err
	}
	if err := db.Model(&model.SalePayment{}).Select("COALESCE(SUM(amount), 0)").
		Where("paid_at < ?", t).Scan(&payments).Error; err != nil {
		return 0, err
	}
	if err := db.Table("sale_payments sp").Joins("JOIN sales s ON s.id = sp.sale_id").
		Select("COALESCE(SUM(sp.amount), 0)").
		Where("s.refunded_at < ? AND s.status = ?", t, "REFUNDED").Scan(&refundedPayments).Error; err != nil {
		return 0, err
	}
	expected := completed + payments - refunded - refundedPayments

	var posted, supplierPosted, supplierPaid, refundsPosted, refunds int64
	if err := db.Model(&model.FinancialAccountEntry{}).Select("COALESCE(SUM(amount), 0)").
		Where("occurred_at < ? AND kind IN ?", t, []string{"SALE", "RECEIVABLE", "SALE_REFUND"}).Scan(&posted).Error; err != nil {
		return 0, err
	}
	if err := db.Model(&model.FinancialAccountEntry{}).Select("COALESCE(SUM(amount), 0)").
		Where("occurred_at < ? AND kind = ?", t, "SUPPLIER_PAYMENT").Scan(&supplierPosted).Error; err != nil {
		return 0, err
	}
	// The part of a payment taken from supplier credit never was money.
	if err := db.Model(&model.SupplierPayment{}).Select("COALESCE(SUM(amount - credit_amount), 0)").
		Where("paid_at < ?", t).Scan(&supplierPaid).Error; err != nil {
		return 0, err
	}
	// Money suppliers paid back (card RT1) and what the ledger posted of it.
	if err := db.Model(&model.SupplierRefund{}).Select("COALESCE(SUM(amount), 0)").
		Where("received_at < ?", t).Scan(&refunds).Error; err != nil {
		return 0, err
	}
	if err := db.Model(&model.FinancialAccountEntry{}).Select("COALESCE(SUM(amount), 0)").
		Where("occurred_at < ? AND kind = ?", t, "SUPPLIER_REFUND").Scan(&refundsPosted).Error; err != nil {
		return 0, err
	}
	// supplierPosted is negative: what left the accounts for suppliers.
	return (expected - posted) - (supplierPaid + supplierPosted) + (refunds - refundsPosted), nil
}

// receivablesAt lists what each customer still owed at t on credit sales.
func receivablesAt(db *gorm.DB, t time.Time) ([]*financeifacev1.PartyAmount, error) {
	open := func(q *gorm.DB, p string) *gorm.DB {
		return q.Where(p+"is_credit AND "+p+"completed_at < ? AND "+p+"status IN ? AND ("+p+"refunded_at IS NULL OR "+p+"refunded_at >= ?)",
			t, []string{"COMPLETED", "REFUNDED"}, t)
	}
	var owed []struct {
		CustomerID *string
		Total      int64
	}
	if err := open(db.Model(&model.Sale{}), "").
		Select("customer_id, COALESCE(SUM(total - down_payment), 0) AS total").
		Group("customer_id").Scan(&owed).Error; err != nil {
		return nil, err
	}
	var paid []struct {
		CustomerID *string
		Total      int64
	}
	if err := open(db.Table("sale_payments sp").Joins("JOIN sales s ON s.id = sp.sale_id"), "s.").
		Where("sp.paid_at < ?", t).
		Select("s.customer_id AS customer_id, COALESCE(SUM(sp.amount), 0) AS total").
		Group("s.customer_id").Scan(&paid).Error; err != nil {
		return nil, err
	}
	per := map[string]int64{}
	for _, o := range owed {
		per[common.Deref(o.CustomerID)] += o.Total
	}
	for _, p := range paid {
		per[common.Deref(p.CustomerID)] -= p.Total
	}
	ids := make([]string, 0, len(per))
	for id := range per {
		if id != "" {
			ids = append(ids, id)
		}
	}
	names := map[string]string{}
	if len(ids) > 0 {
		var cs []model.Customer
		if err := db.Select("id, name").Where("id IN ?", ids).Find(&cs).Error; err != nil {
			return nil, err
		}
		for _, c := range cs {
			names[c.ID] = c.Name
		}
	}
	var out []*financeifacev1.PartyAmount
	for id, v := range per {
		if v != 0 {
			out = append(out, &financeifacev1.PartyAmount{Id: id, Name: names[id], Amount: v})
		}
	}
	sortParties(out)
	return out, nil
}

// payablesAt nets, per purchase order, what was received (at lot cost) and
// returned before t against what was paid before t; the positives are supplier
// debt, the negatives advances. Both are summed per supplier.
func payablesAt(db *gorm.DB, t time.Time) (payables, advances []*financeifacev1.PartyAmount, err error) {
	var received []struct {
		PurchaseOrderID string
		Total           int64
	}
	if err = db.Table("stock_movements sm").
		Joins("JOIN batches b ON b.id = sm.batch_id").
		Joins("JOIN purchase_receipt_items pri ON pri.batch_id = sm.batch_id").
		Joins("JOIN purchase_receipts pr ON pr.id = pri.purchase_receipt_id").
		// A supplier return's own movements (card RT1) settle with the
		// supplier, not through the order they once arrived on.
		Where("sm.created_at < ? AND sm.type IN ? AND sm.purchase_return_item_id IS NULL", t, []string{"PURCHASE", "PURCHASE_RETURN"}).
		Select("pr.purchase_order_id AS purchase_order_id, COALESCE(SUM(sm.qty * b.cost_price), 0) AS total").
		Group("pr.purchase_order_id").Scan(&received).Error; err != nil {
		return nil, nil, err
	}
	var paid []struct {
		PurchaseOrderID string
		Total           int64
	}
	if err = db.Model(&model.SupplierPayment{}).Where("paid_at < ?", t).
		Select("purchase_order_id, COALESCE(SUM(amount), 0) AS total").
		Group("purchase_order_id").Scan(&paid).Error; err != nil {
		return nil, nil, err
	}
	perPO := map[string]int64{}
	for _, r := range received {
		perPO[r.PurchaseOrderID] += r.Total
	}
	for _, p := range paid {
		perPO[p.PurchaseOrderID] -= p.Total
	}
	// Potong tagihan of supplier returns (card RT1; the legacy returns are
	// in the untagged PURCHASE_RETURN movements above).
	var billed []struct {
		PurchaseOrderID string
		Total           int64
	}
	if err = db.Table("purchase_return_settlements s").
		Joins("JOIN purchase_returns r ON r.id = s.purchase_return_id").
		Where("s.money_form = ? AND s.settled_at < ? AND s.purchase_order_id IS NOT NULL AND NOT r.is_legacy", "BILL", t).
		Select("s.purchase_order_id AS purchase_order_id, COALESCE(SUM(s.money_amount), 0) AS total").
		Group("s.purchase_order_id").Scan(&billed).Error; err != nil {
		return nil, nil, err
	}
	for _, p := range billed {
		perPO[p.PurchaseOrderID] -= p.Total
	}
	if len(perPO) == 0 {
		return nil, nil, nil
	}
	ids := make([]string, 0, len(perPO))
	for id := range perPO {
		ids = append(ids, id)
	}
	var pos []model.PurchaseOrder
	if err = db.Select("id, supplier_id").Where("id IN ?", ids).Find(&pos).Error; err != nil {
		return nil, nil, err
	}
	supplierOf := map[string]string{}
	var supIDs []string
	for _, po := range pos {
		supplierOf[po.ID] = po.SupplierID
		supIDs = append(supIDs, po.SupplierID)
	}
	names := map[string]string{}
	if len(supIDs) > 0 {
		var sups []model.Supplier
		if err = db.Select("id, name").Where("id IN ?", common.DedupeIDs(supIDs)).Find(&sups).Error; err != nil {
			return nil, nil, err
		}
		for _, s := range sups {
			names[s.ID] = s.Name
		}
	}
	debt, credit := map[string]int64{}, map[string]int64{}
	for po, v := range perPO {
		if v > 0 {
			debt[supplierOf[po]] += v
		} else if v < 0 {
			credit[supplierOf[po]] -= v
		}
	}
	for id, v := range debt {
		payables = append(payables, &financeifacev1.PartyAmount{Id: id, Name: names[id], Amount: v})
	}
	for id, v := range credit {
		advances = append(advances, &financeifacev1.PartyAmount{Id: id, Name: names[id], Amount: v})
	}
	sortParties(payables)
	sortParties(advances)
	return payables, advances, nil
}

func warehouseNames(db *gorm.DB) (map[string]string, error) {
	var whs []model.Warehouse
	if err := db.Select("id, name").Find(&whs).Error; err != nil {
		return nil, err
	}
	out := map[string]string{}
	for _, w := range whs {
		out[w.ID] = w.Name
	}
	return out, nil
}

// sortParties orders a breakdown biggest first, then by name.
func sortParties(p []*financeifacev1.PartyAmount) {
	sort.Slice(p, func(i, j int) bool {
		if p[i].Amount != p[j].Amount {
			return p[i].Amount > p[j].Amount
		}
		if p[i].Name != p[j].Name {
			return p[i].Name < p[j].Name
		}
		return p[i].Id < p[j].Id
	})
}

func accountType(s string) financeifacev1.AccountType {
	switch s {
	case "CASH":
		return financeifacev1.AccountType_ACCOUNT_TYPE_CASH
	case "BANK":
		return financeifacev1.AccountType_ACCOUNT_TYPE_BANK
	case "EWALLET":
		return financeifacev1.AccountType_ACCOUNT_TYPE_EWALLET
	}
	return financeifacev1.AccountType_ACCOUNT_TYPE_UNSPECIFIED
}

func accountStatus(s string) financeifacev1.AccountStatus {
	if s == "ARCHIVED" {
		return financeifacev1.AccountStatus_ACCOUNT_STATUS_ARCHIVED
	}
	return financeifacev1.AccountStatus_ACCOUNT_STATUS_ACTIVE
}
