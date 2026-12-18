package common

// Product kinds, as stored in products.product_kind (migration 00075). Core,
// not a restaurant switch: every pharmacy and retail product is an ITEM; the
// restaurant pack shows INGREDIENTs (Bahan baku).
const (
	// ProductKindItem is sold at the till: a retail product, a medicine, a
	// restaurant's menu item. The default and every pre-00075 row.
	ProductKindItem = "ITEM"
	// ProductKindIngredient is bought, stocked, counted and moved like any
	// product, but never sold: SaleService.AddItem refuses it and the till
	// never lists it.
	ProductKindIngredient = "INGREDIENT"
)

// NormalizeProductKind reads a stored kind: "" and anything unknown are ITEM,
// the behaviour every row had before the column existed.
func NormalizeProductKind(kind string) string {
	if kind == ProductKindIngredient {
		return ProductKindIngredient
	}
	return ProductKindItem
}

// IsSellableKind reports whether a product of this stored kind may be sold.
func IsSellableKind(kind string) bool {
	return NormalizeProductKind(kind) == ProductKindItem
}
