package sale

import (
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/events"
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
// event. The order's type falls back to Makan di sini. The ticket printer and
// the kitchen screen (card R8) read the event; a dish taken off after firing
// (BATAL) is R8 too.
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
	return nil
}
