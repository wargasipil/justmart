package restoreport

import (
	"fmt"
	"sort"
	"time"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// acc gathers one row's figures; finish turns them into the wire message.
type acc struct {
	key, name, group string
	sales, orders     int64
	portions          int64
	foodSales         int64
	service           int64
	hpp, commission   int64
	// The food cost target, weighted by the menu sales of dishes with one.
	targetW, targetS int64
}

func (a *acc) addTarget(target int32, sales int64) {
	if target > 0 && sales > 0 {
		a.targetW += int64(target) * sales
		a.targetS += sales
	}
}

// addOrder adds a whole order (the order-level views and the total).
func (a *acc) addOrder(o *order, c *catalog) {
	a.sales += o.sign * o.total
	a.orders += o.sign
	a.service += o.sign * o.service
	a.foodSales += o.sign * (o.total - o.service)
	a.commission += o.sign * o.commission
	for _, l := range o.lines {
		a.portions += o.sign * l.qty
		a.hpp += o.sign * l.hpp
		a.addTarget(c.target(l.productID), o.sign*l.lineTotal)
	}
}

// addLine adds one dish (the menu and category views).
func (a *acc) addLine(o *order, l line, c *catalog) {
	a.sales += o.sign * l.lineTotal
	a.foodSales += o.sign * l.lineTotal
	a.portions += o.sign * l.qty
	a.hpp += o.sign * l.hpp
	a.addTarget(c.target(l.productID), o.sign*l.lineTotal)
}

// ratioBP is n / d in basis points, rounded half up (0 when d <= 0).
func ratioBP(n, d int64) int32 {
	if d <= 0 {
		return 0
	}
	if n < 0 {
		return -ratioBP(-n, d)
	}
	return int32((n*10000 + d/2) / d)
}

func (a *acc) figures() *posifacev1.RestoFigures {
	f := &posifacev1.RestoFigures{
		Sales: a.sales, Orders: a.orders, Portions: a.portions, FoodSales: a.foodSales, ServiceCharge: a.service,
		Hpp: a.hpp, Commission: a.commission, GrossProfit: a.sales - a.hpp - a.commission,
		FoodCostBp: ratioBP(a.hpp, a.foodSales),
	}
	if a.targetS > 0 {
		f.TargetBp = int32((a.targetW + a.targetS/2) / a.targetS)
	}
	return f
}

func (a *acc) row() *posifacev1.RestoReportRow {
	return &posifacev1.RestoReportRow{Key: a.key, Name: a.name, Group: a.group, Figures: a.figures()}
}

// rows keeps its accumulators in the order they were first seen.
type rows struct {
	byKey map[string]*acc
	order []*acc
}

func newRows() *rows { return &rows{byKey: map[string]*acc{}} }

func (r *rows) get(key string) *acc {
	a, ok := r.byKey[key]
	if !ok {
		a = &acc{key: key}
		r.byKey[key] = a
		r.order = append(r.order, a)
	}
	return a
}

// bySales sorts highest sales first, then name, then key.
func (r *rows) bySales() []*acc {
	out := append([]*acc(nil), r.order...)
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].sales != out[j].sales {
			return out[i].sales > out[j].sales
		}
		if out[i].name != out[j].name {
			return out[i].name < out[j].name
		}
		return out[i].key < out[j].key
	})
	return out
}

func (r *rows) wire(list []*acc) []*posifacev1.RestoReportRow {
	out := make([]*posifacev1.RestoReportRow, 0, len(list))
	for _, a := range list {
		out = append(out, a.row())
	}
	return out
}

// Order type keys, in the order the screens list them.
const (
	typeDineIn   = "DINE_IN"
	typeTakeaway = "TAKEAWAY"
	typeOjol     = "OJOL"
	typeOther    = "OTHER"
)

var typeOrder = []string{typeDineIn, typeTakeaway, typeOjol, typeOther}

func typeKey(o *order) string {
	switch o.orderType {
	case typeDineIn, typeTakeaway, typeOjol:
		return o.orderType
	}
	return typeOther
}

func hourKey(at time.Time) string { return fmt.Sprintf("%02d", at.In(time.Local).Hour()) }

// total folds every order.
func total(orders []*order, c *catalog) *acc {
	a := &acc{}
	for _, o := range orders {
		a.addOrder(o, c)
	}
	return a
}

// menuRows: one row per dish; an order counts once per dish it holds.
func menuRows(orders []*order, c *catalog) *rows {
	r := newRows()
	for _, o := range orders {
		seen := map[string]bool{}
		for _, l := range o.lines {
			a := r.get(l.productID)
			a.name = c.productName[l.productID]
			a.group = c.catName[c.productCat[l.productID]]
			a.addLine(o, l, c)
			if !seen[l.productID] {
				seen[l.productID] = true
				a.orders += o.sign
			}
		}
	}
	return r
}

func categoryRows(orders []*order, c *catalog) *rows {
	r := newRows()
	for _, o := range orders {
		seen := map[string]bool{}
		for _, l := range o.lines {
			cat := c.productCat[l.productID]
			a := r.get(cat)
			a.name = c.catName[cat]
			a.addLine(o, l, c)
			if !seen[cat] {
				seen[cat] = true
				a.orders += o.sign
			}
		}
	}
	return r
}

// orderRows folds whole orders by key (keyOf returns the key and its name).
func orderRows(orders []*order, c *catalog, keyOf func(*order) (string, string)) *rows {
	r := newRows()
	for _, o := range orders {
		k, name := keyOf(o)
		a := r.get(k)
		if name != "" {
			a.name = name
		}
		a.addOrder(o, c)
	}
	return r
}

func hourRows(orders []*order, c *catalog) []*acc {
	r := orderRows(orders, c, func(o *order) (string, string) { return hourKey(o.at), "" })
	out := make([]*acc, 0, 24)
	for h := 0; h < 24; h++ {
		out = append(out, r.get(fmt.Sprintf("%02d", h)))
	}
	return out
}

func typeRows(orders []*order, c *catalog) []*acc {
	r := orderRows(orders, c, func(o *order) (string, string) { return typeKey(o), "" })
	out := []*acc{}
	for _, k := range typeOrder {
		if a, ok := r.byKey[k]; ok {
			out = append(out, a)
		}
	}
	return out
}

// dashboardTypeRows: Makan di sini, Bawa pulang, each ojol channel, then an
// ojol order with no channel and orders with no type.
func dashboardTypeRows(orders []*order, c *catalog) []*acc {
	r := orderRows(orders, c, func(o *order) (string, string) {
		k := typeKey(o)
		if k == typeOjol && o.channelID != "" {
			return "channel:" + o.channelID, o.channel
		}
		return k, ""
	})
	out := []*acc{}
	for _, k := range []string{typeDineIn, typeTakeaway} {
		if a, ok := r.byKey[k]; ok {
			out = append(out, a)
		}
	}
	var channels []*acc
	for _, a := range r.order {
		if len(a.key) > 8 && a.key[:8] == "channel:" {
			channels = append(channels, a)
		}
	}
	sort.SliceStable(channels, func(i, j int) bool { return channels[i].sales > channels[j].sales })
	out = append(out, channels...)
	for _, k := range []string{typeOjol, typeOther} {
		if a, ok := r.byKey[k]; ok {
			out = append(out, a)
		}
	}
	return out
}
