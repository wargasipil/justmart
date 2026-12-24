package sale

import (
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/events"
	"github.com/justmart/backend/internal/history"
	"github.com/justmart/backend/internal/kitchen"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// Kasir resto (card R5): order types and the kitchen send.

// Order types as stored in sales.order_type ("" = not a restaurant order).
const (
	orderTypeDineIn   = "DINE_IN"
	orderTypeTakeaway = "TAKEAWAY"
	orderTypeOjol     = "OJOL"
)

func orderTypeToString(t posifacev1.OrderType) (string, bool) {
	switch t {
	case posifacev1.OrderType_ORDER_TYPE_DINE_IN:
		return orderTypeDineIn, true
	case posifacev1.OrderType_ORDER_TYPE_TAKEAWAY:
		return orderTypeTakeaway, true
	case posifacev1.OrderType_ORDER_TYPE_OJOL:
		return orderTypeOjol, true
	}
	return "", false
}

// orderTypeWords is the receipt's words for an order type (the printer prints
// Indonesian, like every other receipt line).
func orderTypeWords(s string) string {
	switch s {
	case orderTypeDineIn:
		return "Makan di sini"
	case orderTypeTakeaway:
		return "Bawa pulang"
	case orderTypeOjol:
		return "Ojol"
	}
	return ""
}

func orderTypeFromString(s string) posifacev1.OrderType {
	switch s {
	case orderTypeDineIn:
		return posifacev1.OrderType_ORDER_TYPE_DINE_IN
	case orderTypeTakeaway:
		return posifacev1.OrderType_ORDER_TYPE_TAKEAWAY
	case orderTypeOjol:
		return posifacev1.OrderType_ORDER_TYPE_OJOL
	}
	return posifacev1.OrderType_ORDER_TYPE_UNSPECIFIED
}

// fireKitchen sends the kitchen what it has not had of the order yet: every
// line's qty - fired_qty, as ONE KitchenOrderFired event (written in tx, the
// send's own transaction), then raises fired_qty to qty. Nothing new = no
// event. The order's type falls back to Makan di sini. Dapur (card R8): the
// same send writes the kitchen tickets (one per station, kitchen.Fire) that
// the kitchen screen shows and the ticket printer prints; a dish taken off
// after firing writes a BATAL ticket (voidFired).
func fireKitchen(tx *gorm.DB, sale *model.Sale, actorID string, paid bool, now time.Time) error {
	if sale.OrderType == "" {
		sale.OrderType = orderTypeDineIn
		if err := tx.Model(&model.Sale{}).Where("id = ?", sale.ID).Update("order_type", sale.OrderType).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
	}
	var items []model.SaleItem
	if err := tx.Preload("Options", func(db *gorm.DB) *gorm.DB { return db.Order("sort_order") }).
		Where("sale_id = ?", sale.ID).Order("created_at, id").Find(&items).Error; err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	type prod struct {
		ID         string  `gorm:"column:id"`
		Name       string  `gorm:"column:name"`
		CategoryID *string `gorm:"column:category_id"`
	}
	ids := make([]string, 0, len(items))
	first := true
	for _, it := range items {
		ids = append(ids, it.ProductID)
		if it.FiredQty > 0 {
			first = false
		}
	}
	var prods []prod
	if len(ids) > 0 {
		if err := tx.Table("products").Select("id, name, category_id").Where("id IN ?", ids).Scan(&prods).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
	}
	byID := make(map[string]prod, len(prods))
	for _, p := range prods {
		byID[p.ID] = p
	}

	ev := events.KitchenOrderFired{
		SaleID: sale.ID, WarehouseID: common.Deref(sale.WarehouseID), QueueNo: sale.QueueNo,
		OrderName: sale.OrderName, OrderType: sale.OrderType, First: first, Paid: paid,
		ActorID: actorID, OccurredAt: now.Unix(),
	}
	// Meja (card R7): a table's bill is ticketed with its table.
	tname, err := TableTitle(tx, sale)
	if err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	ev.TableName = tname
	for _, it := range items {
		n := it.Qty - it.FiredQty
		if n <= 0 {
			continue
		}
		opts := make([]string, 0, len(it.Options))
		for _, o := range it.Options {
			opts = append(opts, o.Name)
		}
		p := byID[it.ProductID]
		ev.Lines = append(ev.Lines, events.KitchenFiredLine{
			SaleItemID: it.ID, ProductID: it.ProductID, ProductName: p.Name, CategoryID: common.Deref(p.CategoryID),
			Qty: n, UnitName: it.UnitName, Options: opts, Note: strings.TrimSpace(it.Note),
		})
		if err := tx.Model(&model.SaleItem{}).Where("id = ?", it.ID).Update("fired_qty", it.Qty).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
	}
	if len(ev.Lines) == 0 {
		return nil
	}
	if _, err := events.Enqueue(tx, events.TopicKitchenOrderFired, ev); err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	o, err := kitchenOrder(tx, sale, actorID, ev.TableName)
	if err != nil {
		return err
	}
	lines := make([]kitchen.Line, 0, len(ev.Lines))
	for _, l := range ev.Lines {
		lines = append(lines, kitchen.Line{
			SaleItemID: l.SaleItemID, ProductID: l.ProductID, ProductName: l.ProductName, CategoryID: l.CategoryID,
			Qty: l.Qty, UnitName: l.UnitName, Options: l.Options, Note: l.Note,
		})
	}
	if _, err := kitchen.Fire(tx, o, lines, now); err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	// Riwayat: "Dikirim ke dapur" with the dishes (card HS1).
	return recordSaleBy(tx, auth.Principal{UserID: actorID}, sale.ID, history.SaleSent, history.D{"lines": kitchenLines(lines), "paid": paid})
}

// kitchenLines is the dishes of a kitchen ticket for a Riwayat line.
func kitchenLines(lines []kitchen.Line) []history.D {
	out := make([]history.D, 0, len(lines))
	for _, l := range lines {
		out = append(out, history.D{"product": l.ProductName, "qty": l.Qty, "unit": l.UnitName})
	}
	return out
}

// kitchenOrder is the order as its kitchen tickets name it: the table (and
// bill letter), the queue number, who took it (the Pelayan who opened the
// table, else whoever sent it) and who is acting now.
func kitchenOrder(tx *gorm.DB, sale *model.Sale, actorID, tableName string) (kitchen.Order, error) {
	o := kitchen.Order{
		SaleID: sale.ID, WarehouseID: common.Deref(sale.WarehouseID), QueueNo: sale.QueueNo,
		OrderName: sale.OrderName, OrderType: sale.OrderType, TableName: tableName, ActorID: actorID,
	}
	if tableName == "" {
		t, err := TableTitle(tx, sale)
		if err != nil {
			return o, connect.NewError(connect.CodeInternal, err)
		}
		o.TableName = t
	}
	ids := []string{actorID}
	if w := common.Deref(sale.WaiterUserID); w != "" {
		ids = append(ids, w)
	}
	type row struct {
		ID    string `gorm:"column:id"`
		Name  string `gorm:"column:name"`
		Email string `gorm:"column:email"`
	}
	var rows []row
	if err := tx.Table("users").Select("id, name, email").Where("id IN ?", ids).Scan(&rows).Error; err != nil {
		return o, connect.NewError(connect.CodeInternal, err)
	}
	names := map[string]string{}
	for _, r := range rows {
		n := strings.TrimSpace(r.Name)
		if n == "" {
			n = r.Email
		}
		names[r.ID] = n
	}
	o.ActorName = names[actorID]
	o.WaiterName = o.ActorName
	if w := common.Deref(sale.WaiterUserID); w != "" && names[w] != "" {
		o.WaiterName = names[w]
	}
	return o, nil
}

// fired is a dish the kitchen already had that is being taken off: the line
// as it was, and how many of it.
type fired struct {
	item model.SaleItem
	qty  int32
}

// voidFired writes the BATAL tickets (and so the void log) for dishes taken
// off after the kitchen had them: by anyone (San's decision), from a line
// lowered, removed or changed, or the whole order cancelled. A line the
// kitchen never had (fired_qty 0) writes nothing.
func voidFired(tx *gorm.DB, sale *model.Sale, actorID, reason string, offs []fired, now time.Time) error {
	var lines []kitchen.Line
	ids := make([]string, 0, len(offs))
	for _, f := range offs {
		if f.qty > 0 {
			ids = append(ids, f.item.ProductID)
		}
	}
	if len(ids) == 0 {
		return nil
	}
	type prod struct {
		ID         string  `gorm:"column:id"`
		Name       string  `gorm:"column:name"`
		CategoryID *string `gorm:"column:category_id"`
	}
	var prods []prod
	if err := tx.Table("products").Select("id, name, category_id").Where("id IN ?", ids).Scan(&prods).Error; err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	byID := map[string]prod{}
	for _, p := range prods {
		byID[p.ID] = p
	}
	for _, f := range offs {
		if f.qty <= 0 {
			continue
		}
		var opts []model.SaleItemOption
		if err := tx.Where("sale_item_id = ?", f.item.ID).Order("sort_order").Find(&opts).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		names := make([]string, 0, len(opts))
		for _, o := range opts {
			names = append(names, o.Name)
		}
		p := byID[f.item.ProductID]
		lines = append(lines, kitchen.Line{
			SaleItemID: f.item.ID, ProductID: f.item.ProductID, ProductName: p.Name, CategoryID: common.Deref(p.CategoryID),
			Qty: f.qty, UnitName: f.item.UnitName, Options: names, Note: strings.TrimSpace(f.item.Note),
			Amount: lineShare(f.item.LineTotal, f.qty, f.item.Qty),
		})
	}
	o, err := kitchenOrder(tx, sale, actorID, "")
	if err != nil {
		return err
	}
	if _, err := kitchen.Void(tx, o, lines, reason, now); err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	// Riwayat: "Menu dibatalkan (BATAL)" with the dishes and reason (card HS1).
	return recordSaleBy(tx, auth.Principal{UserID: actorID}, sale.ID, history.SaleItemVoided, history.D{"lines": kitchenLines(lines), "reason": strings.TrimSpace(reason)})
}

// lineShare is what qty portions of a line of lineQty portions worth total
// come to (rounded to the rupiah): a BATAL's "Nilai batal".
func lineShare(total int64, qty, lineQty int32) int64 {
	if lineQty <= 0 || qty <= 0 {
		return 0
	}
	if qty >= lineQty {
		return total
	}
	return (total*int64(qty) + int64(lineQty)/2) / int64(lineQty)
}

// checkReason bounds a BATAL reason.
func checkReason(reason string) error {
	if len([]rune(strings.TrimSpace(reason))) > common.MaxVoidReasonLen {
		return errMaxLen("kitchen.reason_too_long", "reason", common.MaxVoidReasonLen)
	}
	return nil
}

// KitchenStatusToProto maps kitchen.Order* to the API enum.
func KitchenStatusToProto(s string) posifacev1.KitchenStatus {
	switch s {
	case kitchen.OrderInKitchen:
		return posifacev1.KitchenStatus_KITCHEN_STATUS_IN_KITCHEN
	case kitchen.OrderReady:
		return posifacev1.KitchenStatus_KITCHEN_STATUS_READY
	case kitchen.OrderServed:
		return posifacev1.KitchenStatus_KITCHEN_STATUS_SERVED
	}
	return posifacev1.KitchenStatus_KITCHEN_STATUS_UNSPECIFIED
}

// OrderTypeToProto is the API enum of a stored order type (for KitchenService).
func OrderTypeToProto(s string) posifacev1.OrderType { return orderTypeFromString(s) }

// TableTitle is how a ticket and the waiter's bell name a table's bill: the
// table ("4"), with the bill's letter when the table holds more than one bill
// or this one is not its first ("4 B"). "" = not on a table.
func TableTitle(tx *gorm.DB, sale *model.Sale) (string, error) {
	tid := common.Deref(sale.TableID)
	if tid == "" {
		return "", nil
	}
	var tname string
	if err := tx.Model(&model.DiningTable{}).Where("id = ?", tid).Select("name").Scan(&tname).Error; err != nil {
		return "", err
	}
	label := sale.BillLabel
	if label == "A" {
		var n int64
		if err := tx.Model(&model.Sale{}).Where("table_id = ? AND status = ? AND id <> ?", tid, common.SaleStatusDraft, sale.ID).Count(&n).Error; err != nil {
			return "", err
		}
		if n == 0 {
			label = ""
		}
	}
	return strings.TrimSpace(tname + " " + label), nil
}
