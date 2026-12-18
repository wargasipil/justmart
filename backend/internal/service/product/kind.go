package product

import (
	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/service/common"
)

// kindFromProto maps a written kind to the stored string: UNSPECIFIED (and any
// unknown value) is ITEM, so a client that predates kinds keeps creating
// sellable products.
func kindFromProto(k inventoryifacev1.ProductKind) string {
	if k == inventoryifacev1.ProductKind_PRODUCT_KIND_INGREDIENT {
		return common.ProductKindIngredient
	}
	return common.ProductKindItem
}

// kindToProto maps the stored column to the wire.
func kindToProto(s string) inventoryifacev1.ProductKind {
	if common.NormalizeProductKind(s) == common.ProductKindIngredient {
		return inventoryifacev1.ProductKind_PRODUCT_KIND_INGREDIENT
	}
	return inventoryifacev1.ProductKind_PRODUCT_KIND_ITEM
}

// kindFilter is the stored kind a list filter asks for; "" = every kind.
func kindFilter(k inventoryifacev1.ProductKind) string {
	switch k {
	case inventoryifacev1.ProductKind_PRODUCT_KIND_ITEM:
		return common.ProductKindItem
	case inventoryifacev1.ProductKind_PRODUCT_KIND_INGREDIENT:
		return common.ProductKindIngredient
	default:
		return ""
	}
}
