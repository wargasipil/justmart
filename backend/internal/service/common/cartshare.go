package common

import (
	"math/bits"
	"sort"

	"gorm.io/gorm"
)

// CartDiscountShares spreads a restock order's order-level discount
// (purchase_orders.cart_discount, a fixed amount) over its lines in
// proportion to each line's NET subtotal (after its own line discount), so
// the discount reaches the cost of the lots those lines become (card BF2,
// v2.1.1; before it, the order discount lowered the bill but never the lot
// cost, and margins on such orders were understated by it).
//
// The shares add up to exactly min(cart, sum(subtotals)): each line first
// gets the floor of its proportional share, then the leftover rupiah go one
// each to the lines with the largest remainders (ties: the earlier line).
// The result is index-aligned with subtotals. A non-positive cart or total
// gives all zeros.
func CartDiscountShares(cart int64, subtotals []int64) []int64 {
	out := make([]int64, len(subtotals))
	var total int64
	for _, s := range subtotals {
		if s > 0 {
			total += s
		}
	}
	if cart <= 0 || total <= 0 {
		return out
	}
	if cart > total {
		cart = total
	}
	type rem struct {
		i int
		r int64
	}
	rems := make([]rem, 0, len(subtotals))
	var given int64
	for i, s := range subtotals {
		if s <= 0 {
			continue
		}
		// cart*s in 128 bits: both are rupiah amounts and their product can
		// pass 2^63 on a very large order.
		hi, lo := bits.Mul64(uint64(cart), uint64(s))
		q, r := bits.Div64(hi, lo, uint64(total)) // hi < total since cart <= total
		out[i] = int64(q)
		given += out[i]
		rems = append(rems, rem{i, int64(r)})
	}
	sort.SliceStable(rems, func(a, b int) bool { return rems[a].r > rems[b].r })
	for k := 0; given < cart && k < len(rems); k++ {
		out[rems[k].i]++
		given++
	}
	return out
}

// CartShareRow is one restock order line as CartDiscountSharesFor reads it.
type cartShareRow struct {
	ID              string
	PurchaseOrderID string
	Subtotal        int64
}

// CartDiscountSharesFor returns, for every line of the given restock orders,
// its share of its order's cart discount (CartDiscountShares over the
// order's lines in id order), keyed by purchase_order_items.id. Lines of an
// order without a cart discount are absent (share 0). The three callers of
// NetUnitCost on purchase lines (CreateReceipt, the products on-order value,
// GetProductsSummary) all go through it, so "ongoing" and "ready" valuation
// stay on one basis.
func CartDiscountSharesFor(db *gorm.DB, poIDs []string) (map[string]int64, error) {
	out := map[string]int64{}
	if len(poIDs) == 0 {
		return out, nil
	}
	type order struct {
		ID           string
		CartDiscount int64
	}
	var orders []order
	if err := db.Table("purchase_orders").Select("id, cart_discount").
		Where("id IN ? AND cart_discount > 0", poIDs).Scan(&orders).Error; err != nil {
		return nil, err
	}
	if len(orders) == 0 {
		return out, nil
	}
	ids := make([]string, len(orders))
	cart := make(map[string]int64, len(orders))
	for i, o := range orders {
		ids[i] = o.ID
		cart[o.ID] = o.CartDiscount
	}
	var rows []cartShareRow
	if err := db.Table("purchase_order_items").Select("id, purchase_order_id, subtotal").
		Where("purchase_order_id IN ?", ids).Order("purchase_order_id, id").Scan(&rows).Error; err != nil {
		return nil, err
	}
	byPO := map[string][]cartShareRow{}
	for _, r := range rows {
		byPO[r.PurchaseOrderID] = append(byPO[r.PurchaseOrderID], r)
	}
	for poID, lines := range byPO {
		subs := make([]int64, len(lines))
		for i, l := range lines {
			subs[i] = l.Subtotal
		}
		for i, s := range CartDiscountShares(cart[poID], subs) {
			if s != 0 {
				out[lines[i].ID] = s
			}
		}
	}
	return out, nil
}
