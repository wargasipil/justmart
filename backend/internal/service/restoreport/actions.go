package restoreport

import (
	"context"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/kitchen"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// actions is the dashboard's "Perlu tindakan" in the warehouse, now, urgent
// first (the mockup's order): ingredients below zero (decision 2: a sale is
// never blocked, the stock goes minus and the owner is told), ingredients at
// or below their minimum, tables open past "Meja lama terbuka", open kitchen
// tickets, open drawers. A kind with nothing to do is left out.
func actions(ctx context.Context, db *gorm.DB, wh string) ([]*posifacev1.RestoAction, error) {
	now := time.Now()
	out := []*posifacev1.RestoAction{}
	fail := func(err error) ([]*posifacev1.RestoAction, error) {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	// Ingredients: their stock in this warehouse, against ListLowStock's rule
	// (the item's own minimum, else the shop's threshold).
	threshold, err := common.GetLowStockThreshold(ctx, db)
	if err != nil {
		return fail(err)
	}
	type stock struct {
		ProductID string `gorm:"column:product_id"`
		Name      string `gorm:"column:name"`
		Unit      string `gorm:"column:unit"`
		MinStock  int64  `gorm:"column:min_stock"`
		Qty       int64  `gorm:"column:qty"`
	}
	var stocks []stock
	if err := db.WithContext(ctx).Table("stock_movements AS sm").
		Select("b.product_id AS product_id, p.name AS name, p.unit AS unit, p.min_stock AS min_stock, COALESCE(SUM(sm.qty), 0) AS qty").
		Joins("JOIN batches b ON b.id = sm.batch_id").
		Joins("JOIN products p ON p.id = b.product_id").
		Where("sm.warehouse_id = ? AND p.product_kind = ? AND p.active = ?", wh, common.ProductKindIngredient, true).
		Group("b.product_id, p.name, p.unit, p.min_stock").
		Order("p.name").Scan(&stocks).Error; err != nil {
		return fail(err)
	}
	var neg *posifacev1.RestoAction
	low := int32(0)
	for _, st := range stocks {
		if st.Qty < 0 {
			if neg == nil {
				neg = &posifacev1.RestoAction{Kind: posifacev1.RestoActionKind_RESTO_ACTION_KIND_NEGATIVE_STOCK}
			}
			neg.Count++
			// Name the furthest below zero.
			if -st.Qty > neg.Qty {
				neg.Qty, neg.Name, neg.Unit, neg.RefId = -st.Qty, st.Name, st.Unit, st.ProductID
			}
			continue
		}
		min := st.MinStock
		if min <= 0 {
			min = int64(threshold)
		}
		if st.Qty <= min {
			low++
		}
	}
	if neg != nil {
		out = append(out, neg)
	}
	if low > 0 {
		out = append(out, &posifacev1.RestoAction{Kind: posifacev1.RestoActionKind_RESTO_ACTION_KIND_LOW_STOCK, Count: low})
	}

	// Tables: each open table's oldest bill against "Meja lama terbuka".
	limit, err := common.TableTooLongMin(ctx, db)
	if err != nil {
		return fail(err)
	}
	var bills []model.Sale
	if err := db.WithContext(ctx).Model(&model.Sale{}).Select("id, table_id, created_at").
		Where("warehouse_id = ? AND status = ? AND table_id IS NOT NULL", wh, common.SaleStatusDraft).
		Find(&bills).Error; err != nil {
		return fail(err)
	}
	since := map[string]time.Time{}
	for _, b := range bills {
		id := common.Deref(b.TableID)
		if t, ok := since[id]; !ok || b.CreatedAt.Before(t) {
			since[id] = b.CreatedAt
		}
	}
	var long *posifacev1.RestoAction
	for id, t := range since {
		mins := int32(now.Sub(t) / time.Minute)
		if mins < limit {
			continue
		}
		if long == nil {
			long = &posifacev1.RestoAction{Kind: posifacev1.RestoActionKind_RESTO_ACTION_KIND_TABLE_LONG}
		}
		long.Count++
		if mins > long.Minutes {
			long.Minutes, long.RefId = mins, id
		}
	}
	if long != nil {
		var tbl model.DiningTable
		if err := db.WithContext(ctx).Select("id, name").Where("id = ?", long.RefId).First(&tbl).Error; err == nil {
			long.Name = tbl.Name
		}
		out = append(out, long)
	}

	// The kitchen: open order tickets, and the oldest one's age.
	var tickets []model.KitchenTicket
	if err := db.WithContext(ctx).Model(&model.KitchenTicket{}).Select("id, created_at").
		Where("warehouse_id = ? AND kind = ? AND status = ?", wh, kitchen.KindOrder, kitchen.StatusOpen).
		Order("created_at, id").Find(&tickets).Error; err != nil {
		return fail(err)
	}
	if len(tickets) > 0 {
		out = append(out, &posifacev1.RestoAction{
			Kind: posifacev1.RestoActionKind_RESTO_ACTION_KIND_KITCHEN, Count: int32(len(tickets)),
			Minutes: int32(now.Sub(tickets[0].CreatedAt) / time.Minute),
		})
	}

	// Drawers still open: the oldest one's drawer, who opened it and when.
	var shifts []model.CashShift
	if err := db.WithContext(ctx).Model(&model.CashShift{}).
		Where("warehouse_id = ? AND status = ?", wh, common.ShiftStatusOpen).
		Order("opened_at, id").Find(&shifts).Error; err != nil {
		return fail(err)
	}
	if len(shifts) > 0 {
		sh := shifts[0]
		a := &posifacev1.RestoAction{Kind: posifacev1.RestoActionKind_RESTO_ACTION_KIND_DRAWER_OPEN, Count: int32(len(shifts)), AtUnix: sh.OpenedAt.Unix()}
		var d model.CashDrawer
		if err := db.WithContext(ctx).Select("id, name").Where("id = ?", sh.DrawerID).First(&d).Error; err == nil {
			a.Name = d.Name
		}
		names, err := userNames(ctx, db, []string{sh.OpenedBy})
		if err != nil {
			return nil, err
		}
		a.Who = names[sh.OpenedBy]
		out = append(out, a)
	}
	return out, nil
}
