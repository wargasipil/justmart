package statement

import (
	"time"

	"gorm.io/gorm"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/model"
)

// Supplier returns in the statements (card RT1). A return's movements carry
// stock_movements.purchase_return_item_id; their other side is the supplier:
//
//	sent       persediaan - (the lot's cost)   returns in transit +
//	settled    returns in transit - (that cost); persediaan + (replacement at
//	           its lot's cost); cash / supplier credit / payables (the money);
//	           Kerugian retur = the rest
//
// so a line's loss is read from the records themselves: the cost of what was
// sent, minus the cost of what came back, minus the money agreed. It equals
// the line's stored loss_amount up to the rupiah rounding of a lot cost.

const supplierReturnType = "SUPPLIER_RETURN"

// returnLosses is the Kerugian retur of the supplier-return lines settled in
// [a, b) (a zero = from the beginning).
func returnLosses(db *gorm.DB, a, b time.Time) (int64, error) {
	var goods int64
	q := db.Table("stock_movements sm").
		Joins("JOIN batches bt ON bt.id = sm.batch_id").
		Joins("JOIN purchase_return_items i ON i.id = sm.purchase_return_item_id").
		Joins("JOIN purchase_return_settlements s ON s.id = i.settlement_id")
	q = rangeQ(q, "s.settled_at", a, b)
	if err := q.Select("COALESCE(SUM(-sm.qty * bt.cost_price), 0)").Scan(&goods).Error; err != nil {
		return 0, err
	}
	var money int64
	m := db.Table("purchase_return_items i").
		Joins("JOIN purchase_returns r ON r.id = i.purchase_return_id").
		Joins("JOIN purchase_return_settlements s ON s.id = i.settlement_id").
		Where("i.settle_kind = ? AND NOT r.is_legacy", "MONEY")
	m = rangeQ(m, "s.settled_at", a, b)
	if err := m.Select("COALESCE(SUM(i.settled_amount), 0)").Scan(&money).Error; err != nil {
		return 0, err
	}
	return goods - money, nil
}

type supplierOwed struct {
	inTransit, credit int64
	bySupplier        []*financeifacev1.PartyAmount
}

// supplierReceivablesAt is what suppliers owed the shop at t: goods sent on
// returns not settled by t (at lot cost) and supplier credit.
func supplierReceivablesAt(db *gorm.DB, t time.Time) (*supplierOwed, error) {
	var sent []struct {
		SupplierID string
		Total      int64
	}
	if err := db.Table("stock_movements sm").
		Joins("JOIN batches bt ON bt.id = sm.batch_id").
		Joins("JOIN purchase_return_items i ON i.id = sm.purchase_return_item_id").
		Joins("JOIN purchase_returns r ON r.id = i.purchase_return_id").
		Joins("LEFT JOIN purchase_return_settlements s ON s.id = i.settlement_id").
		Where("sm.type = ? AND sm.created_at < ? AND (s.id IS NULL OR s.settled_at >= ?)", "PURCHASE_RETURN", t, t).
		Select("r.supplier_id AS supplier_id, COALESCE(SUM(-sm.qty * bt.cost_price), 0) AS total").
		Group("r.supplier_id").Scan(&sent).Error; err != nil {
		return nil, err
	}
	var credit []struct {
		SupplierID string
		Total      int64
	}
	if err := db.Model(&model.SupplierCreditEntry{}).Where("occurred_at < ?", t).
		Select("supplier_id, COALESCE(SUM(amount), 0) AS total").Group("supplier_id").Scan(&credit).Error; err != nil {
		return nil, err
	}
	out := &supplierOwed{}
	per := map[string]int64{}
	for _, s := range sent {
		out.inTransit += s.Total
		per[s.SupplierID] += s.Total
	}
	for _, c := range credit {
		out.credit += c.Total
		per[c.SupplierID] += c.Total
	}
	if len(per) == 0 {
		return out, nil
	}
	ids := make([]string, 0, len(per))
	for id := range per {
		ids = append(ids, id)
	}
	var sups []model.Supplier
	if err := db.Select("id, name").Where("id IN ?", ids).Find(&sups).Error; err != nil {
		return nil, err
	}
	names := map[string]string{}
	for _, s := range sups {
		names[s.ID] = s.Name
	}
	for id, v := range per {
		if v != 0 {
			out.bySupplier = append(out.bySupplier, &financeifacev1.PartyAmount{Id: id, Name: names[id], Amount: v})
		}
	}
	sortParties(out.bySupplier)
	return out, nil
}
