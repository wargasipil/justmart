package restoreport

import (
	"context"
	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// maxRangeDays caps a request's range (the analytics report's rule).
const maxRangeDays = 366

// chunk is how many ids go into one IN (...) list.
const chunk = 500

// order is one sale's contribution to a range: + at its completion, - at its
// refund (a sale completed and refunded in the range adds nothing).
type order struct {
	saleID     string
	sign       int64
	at         time.Time
	total      int64
	service    int64
	commission int64
	orderType  string // DINE_IN / TAKEAWAY / OJOL / "" (an order with no type)
	channelID  string
	channel    string
	tableID    string
	personID   string // the Pelayan, else the Kasir
	lines      []line
}

// line is one dish of an order, with what it drew (HPP).
type line struct {
	productID string
	qty       int64
	lineTotal int64
	hpp       int64
}

func (o *order) hpp() int64 {
	var n int64
	for _, l := range o.lines {
		n += l.hpp
	}
	return n
}

// checkRange: a range with a start before its end, at most a year.
func checkRange(from, to int64) error {
	switch {
	case from <= 0:
		return errs.Required("resto_report.bad_range", "from_unix")
	case to <= from:
		return errs.Invalid("resto_report.bad_range", &errorifacev1.InvalidFieldErr{Field: "to_unix", Rule: "not_before_start"})
	case to-from > maxRangeDays*24*3600+3600:
		return errs.Invalid("resto_report.bad_range", &errorifacev1.InvalidFieldErr{Field: "period", Rule: "max_days", Max: maxRangeDays})
	}
	return nil
}

// loadOrders reads every order completed or refunded in [from, to) in the
// warehouse, with its dishes and their HPP: the sale's stock movements x the
// lot's cost (a recipe's ingredient draws are the line's movements too; a
// deficit lot carries the latest purchase price), as the Sales metric does.
func loadOrders(ctx context.Context, db *gorm.DB, wh string, from, to int64) ([]*order, error) {
	f, t := time.Unix(from, 0), time.Unix(to, 0)
	cols := "id, status, total, service_charge, channel_commission, order_type, channel_id, channel_name, table_id, waiter_user_id, cashier_user_id, completed_at, refunded_at"
	var done, back []model.Sale
	if err := db.WithContext(ctx).Model(&model.Sale{}).Select(cols).
		Where("warehouse_id = ? AND status IN ? AND completed_at >= ? AND completed_at < ?", wh,
			[]string{common.SaleStatusCompleted, common.SaleStatusRefunded}, f, t).
		Find(&done).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if err := db.WithContext(ctx).Model(&model.Sale{}).Select(cols).
		Where("warehouse_id = ? AND status = ? AND refunded_at >= ? AND refunded_at < ?", wh, common.SaleStatusRefunded, f, t).
		Find(&back).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out := make([]*order, 0, len(done)+len(back))
	bySale := map[string][]*order{}
	add := func(s *model.Sale, sign int64, at *time.Time) {
		if at == nil {
			return
		}
		o := &order{
			saleID: s.ID, sign: sign, at: *at, total: s.Total, service: s.ServiceCharge, commission: s.ChannelCommission,
			orderType: s.OrderType, channelID: common.Deref(s.ChannelID), channel: s.ChannelName,
			tableID: common.Deref(s.TableID), personID: s.CashierUserID,
		}
		if w := common.Deref(s.WaiterUserID); w != "" {
			o.personID = w
		}
		out = append(out, o)
		bySale[s.ID] = append(bySale[s.ID], o)
	}
	for i := range done {
		add(&done[i], 1, done[i].CompletedAt)
	}
	for i := range back {
		add(&back[i], -1, back[i].RefundedAt)
	}
	if len(bySale) == 0 {
		return out, nil
	}
	ids := make([]string, 0, len(bySale))
	for id := range bySale {
		ids = append(ids, id)
	}
	for i := 0; i < len(ids); i += chunk {
		part := ids[i:min(i+chunk, len(ids))]
		var items []model.SaleItem
		if err := db.WithContext(ctx).Model(&model.SaleItem{}).Select("id, sale_id, product_id, qty, line_total").
			Where("sale_id IN ?", part).Order("sale_id, id").Find(&items).Error; err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		itemIDs := make([]string, 0, len(items))
		for _, it := range items {
			itemIDs = append(itemIDs, it.ID)
		}
		cost := map[string]int64{}
		for j := 0; j < len(itemIDs); j += chunk {
			type row struct {
				SaleItemID string `gorm:"column:sale_item_id"`
				Cost       int64  `gorm:"column:cost"`
			}
			var rows []row
			if err := db.WithContext(ctx).Table("stock_movements AS sm").
				Select("sm.sale_item_id AS sale_item_id, COALESCE(SUM(ABS(sm.qty) * COALESCE(b.cost_price, 0)), 0) AS cost").
				Joins("JOIN batches b ON b.id = sm.batch_id").
				Where("sm.type = ? AND sm.sale_item_id IN ?", "SALE", itemIDs[j:min(j+chunk, len(itemIDs))]).
				Group("sm.sale_item_id").Scan(&rows).Error; err != nil {
				return nil, connect.NewError(connect.CodeInternal, err)
			}
			for _, r := range rows {
				cost[r.SaleItemID] = r.Cost
			}
		}
		for _, it := range items {
			l := line{productID: it.ProductID, qty: int64(it.Qty), lineTotal: it.LineTotal, hpp: cost[it.ID]}
			for _, o := range bySale[it.SaleID] {
				o.lines = append(o.lines, l)
			}
		}
	}
	return out, nil
}

// catalog is what a menu row needs: the dish's name and category, the
// category's name and food cost target (its own, else its group's).
type catalog struct {
	productName map[string]string
	productCat  map[string]string
	catName     map[string]string
	catTarget   map[string]int32
}

func loadCatalog(ctx context.Context, db *gorm.DB, orders []*order) (*catalog, error) {
	c := &catalog{productName: map[string]string{}, productCat: map[string]string{}, catName: map[string]string{}, catTarget: map[string]int32{}}
	set := map[string]struct{}{}
	for _, o := range orders {
		for _, l := range o.lines {
			set[l.productID] = struct{}{}
		}
	}
	ids := make([]string, 0, len(set))
	for id := range set {
		ids = append(ids, id)
	}
	for i := 0; i < len(ids); i += chunk {
		var ps []model.Product
		if err := db.WithContext(ctx).Model(&model.Product{}).Select("id, name, category_id").
			Where("id IN ?", ids[i:min(i+chunk, len(ids))]).Find(&ps).Error; err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		for _, p := range ps {
			c.productName[p.ID] = p.Name
			c.productCat[p.ID] = common.Deref(p.CategoryID)
		}
	}
	// Categories are few: read them all once.
	var cats []model.Category
	if err := db.WithContext(ctx).Model(&model.Category{}).Select("id, name, parent_id, food_cost_target_bp").Find(&cats).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	own := map[string]model.Category{}
	for _, cat := range cats {
		own[cat.ID] = cat
		c.catName[cat.ID] = cat.Name
	}
	for _, cat := range cats {
		target := cat.FoodCostTargetBP
		if target == 0 && cat.ParentID != nil {
			target = own[*cat.ParentID].FoodCostTargetBP
		}
		c.catTarget[cat.ID] = target
	}
	return c, nil
}

func (c *catalog) target(productID string) int32 { return c.catTarget[c.productCat[productID]] }

// userNames reads the names of the given users (the email when no name).
func userNames(ctx context.Context, db *gorm.DB, ids []string) (map[string]string, error) {
	out := map[string]string{}
	if len(ids) == 0 {
		return out, nil
	}
	var us []model.User
	if err := db.WithContext(ctx).Model(&model.User{}).Select("id, name, email").Where("id IN ?", ids).Find(&us).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	for _, u := range us {
		out[u.ID] = u.Name
		if u.Name == "" {
			out[u.ID] = u.Email
		}
	}
	return out, nil
}
