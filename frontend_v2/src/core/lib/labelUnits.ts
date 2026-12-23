import type { Product } from "@gen/inventory_iface/v1/product_pb";

// labelUnits: the sellable units a shelf price can be printed for; a product
// with no unit rows still labels with its own unit and price. Shared by the
// product page's label dialog and the products list's bulk label dialog.
export function labelUnits(p: Product) {
  const units = p.units.filter((u) => u.active && u.sellable).map((u) => ({ id: u.id, name: u.name, price: u.sellPrice }));
  return units.length ? units : [{ id: "", name: p.unit, price: p.unitPrice }];
}
