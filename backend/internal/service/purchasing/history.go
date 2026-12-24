package purchasing

import (
	"context"
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	"github.com/justmart/backend/internal/history"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// Riwayat (card HS1): every write on a restock order or a supplier return
// writes one history line in its own transaction. docs/history.md lists the
// actions and their detail.

// recordPO writes one line on a restock order, done by the request's user.
func recordPO(ctx context.Context, tx *gorm.DB, poID, action string, detail any) error {
	if err := history.Record(ctx, tx, history.DocPurchaseOrder, poID, action, detail); err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	return nil
}

// recordRTN writes one line on a supplier return.
func recordRTN(ctx context.Context, tx *gorm.DB, returnID, action string, detail any) error {
	if err := history.Record(ctx, tx, history.DocSupplierReturn, returnID, action, detail); err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	return nil
}

// poNoOf is an order's number ("" when it has none or is not found).
func poNoOf(tx *gorm.DB, poID string) string {
	if poID == "" {
		return ""
	}
	var no *string
	if err := tx.Model(&model.PurchaseOrder{}).Where("id = ?", poID).Select("po_no").Limit(1).Scan(&no).Error; err != nil {
		return ""
	}
	return common.Deref(no)
}

// productNames maps product id -> name for the given ids.
func productNames(tx *gorm.DB, ids []string) map[string]string {
	out := map[string]string{}
	if len(ids) == 0 {
		return out
	}
	var rows []struct {
		ID   string
		Name string
	}
	if err := tx.Table("products").Select("id", "name").Where("id IN ?", ids).Scan(&rows).Error; err != nil {
		return out
	}
	for _, r := range rows {
		out[r.ID] = r.Name
	}
	return out
}

// lineQty is a line's ordered qty in its own purchase unit (whole packs when
// they divide), else in base units with no unit name.
func lineQty(it *model.PurchaseOrderItem) (int64, string) {
	f := it.UnitFactor
	if f <= 0 {
		f = 1
	}
	if int64(it.OrderedQty)%f == 0 {
		return int64(it.OrderedQty) / f, it.UnitName
	}
	return int64(it.OrderedQty), ""
}

// linePrice is a line's GROSS price of one purchase unit.
func linePrice(it *model.PurchaseOrderItem) int64 {
	if it.PackCostPrice > 0 {
		return it.PackCostPrice
	}
	f := it.UnitFactor
	if f <= 0 {
		f = 1
	}
	return it.UnitCostPrice * f
}

// poLineDetail is one line in a history detail: product, qty, unit.
func poLineDetail(names map[string]string, it *model.PurchaseOrderItem) history.D {
	qty, unit := lineQty(it)
	return history.D{"product": names[it.ProductID], "qty": qty, "unit": unit}
}

// poHeader is the editable header of a draft, for the edit diff.
type poHeader struct {
	InvoiceNo    string
	InvoiceDate  string
	DueAt        string
	Note         string
	PpnEnabled   bool
	CartDiscount int64
	Total        int64
}

func dateText(t *time.Time) string {
	if t == nil {
		return ""
	}
	return t.Format("2006-01-02")
}

func headerOf(po *model.PurchaseOrder) poHeader {
	return poHeader{
		InvoiceNo: po.InvoiceNo, InvoiceDate: dateText(po.InvoiceDate), DueAt: dateText(po.DueAt),
		Note: po.Note, PpnEnabled: po.PpnEnabled, CartDiscount: po.CartDiscount, Total: po.OrderedTotal,
	}
}

// poEditDiff is "what changed" on a draft edit: per line qty / unit / price,
// lines added and removed, the header fields, and the total before -> after.
// Lines match by product + unit first, then by product alone. Returns nil
// when nothing changed.
func poEditDiff(tx *gorm.DB, before, after []model.PurchaseOrderItem, hb, ha poHeader) history.D {
	ids := make([]string, 0, len(before)+len(after))
	for i := range before {
		ids = append(ids, before[i].ProductID)
	}
	for i := range after {
		ids = append(ids, after[i].ProductID)
	}
	names := productNames(tx, ids)
	unitKey := func(it *model.PurchaseOrderItem) string {
		return it.ProductID + "|" + common.Deref(it.ProductUnitID)
	}
	used := make([]bool, len(before))
	match := func(it *model.PurchaseOrderItem) int {
		for i := range before {
			if !used[i] && unitKey(&before[i]) == unitKey(it) {
				return i
			}
		}
		for i := range before {
			if !used[i] && before[i].ProductID == it.ProductID {
				return i
			}
		}
		return -1
	}
	changes := []history.D{}
	for j := range after {
		a := &after[j]
		i := match(a)
		if i < 0 {
			d := poLineDetail(names, a)
			d["kind"] = "added"
			changes = append(changes, d)
			continue
		}
		used[i] = true
		b := &before[i]
		bq, bu := lineQty(b)
		aq, au := lineQty(a)
		if bq != aq || bu != au {
			changes = append(changes, history.D{"kind": "qty", "product": names[a.ProductID], "from": bq, "to": aq, "from_unit": bu, "unit": au})
		}
		if bp, ap := linePrice(b), linePrice(a); bp != ap {
			changes = append(changes, history.D{"kind": "price", "product": names[a.ProductID], "from": bp, "to": ap, "unit": au})
		}
		if b.Subtotal != a.Subtotal && linePrice(b) == linePrice(a) && bq == aq && bu == au {
			changes = append(changes, history.D{"kind": "discount", "product": names[a.ProductID], "from": b.Subtotal, "to": a.Subtotal})
		}
	}
	for i := range before {
		if !used[i] {
			d := poLineDetail(names, &before[i])
			d["kind"] = "removed"
			changes = append(changes, d)
		}
	}
	field := func(name string, from, to any) {
		changes = append(changes, history.D{"kind": "field", "field": name, "from": from, "to": to})
	}
	if hb.InvoiceNo != ha.InvoiceNo {
		field("invoice_no", hb.InvoiceNo, ha.InvoiceNo)
	}
	if hb.InvoiceDate != ha.InvoiceDate {
		field("invoice_date", hb.InvoiceDate, ha.InvoiceDate)
	}
	if hb.DueAt != ha.DueAt {
		field("due_at", hb.DueAt, ha.DueAt)
	}
	if strings.TrimSpace(hb.Note) != strings.TrimSpace(ha.Note) {
		field("note", hb.Note, ha.Note)
	}
	if hb.PpnEnabled != ha.PpnEnabled {
		field("ppn", hb.PpnEnabled, ha.PpnEnabled)
	}
	if hb.CartDiscount != ha.CartDiscount {
		field("cart_discount", hb.CartDiscount, ha.CartDiscount)
	}
	if len(changes) == 0 && hb.Total == ha.Total {
		return nil
	}
	return history.D{"changes": changes, "total_from": hb.Total, "total_to": ha.Total}
}

// accountNameOf is a money account's name ("" = none / not found).
func accountNameOf(tx *gorm.DB, accountID string) string {
	if accountID == "" {
		return ""
	}
	var name string
	if err := tx.Table("financial_accounts").Select("name").Where("id = ?", accountID).Limit(1).Scan(&name).Error; err != nil {
		return ""
	}
	return name
}
