import { useState } from "react";

import type { Product } from "@gen/inventory_iface/v1/product_pb";
import type { Sale, SaleItem } from "@gen/pos_iface/v1/sale_pb";

import { usePack } from "../../pack/active";
import type { PosOptionsPick } from "../../pack/types";
import type { PosCart } from "./usePosCart";

type Target = {
  product: Product;
  unitId: string;
  unitPrice: bigint;
  line: SaleItem | null;
  gate?: (s: Sale) => boolean;
};

// usePosOptions wires the pack's options dialog (menu options, card R6) into
// the Kasir: a product with option groups opens it instead of being added at
// once, and a line's "Ubah" opens it on that line. A pack without the dialog
// gets nothing here (wants is always false), so the Kasir works as before.
export function usePosOptions(cart: PosCart, products: ReadonlyMap<string, Product>, onAdded: () => void) {
  const { posOptionsDialog: Dialog } = usePack();
  const [target, setTarget] = useState<Target | null>(null);

  const wants = (p: Product) => !!Dialog && p.optionGroups > 0;
  const priceOf = (p: Product, unitId: string) => p.units.find((u) => u.id === unitId)?.sellPrice ?? p.unitPrice;

  const open = (p: Product, unitId: string, gate?: (s: Sale) => boolean) =>
    setTarget({ product: p, unitId, unitPrice: priceOf(p, unitId), line: null, gate });

  const edit = (item: SaleItem) => {
    const p = products.get(item.productId);
    if (!p) return;
    setTarget({ product: p, unitId: item.productUnitId, unitPrice: item.listPriceSnapshot || priceOf(p, item.productUnitId), line: item });
  };

  const submit = async (pick: PosOptionsPick): Promise<boolean> => {
    const t = target;
    if (!t) return false;
    if (t.line) return cart.setItemOptions(t.line, pick.optionIds, pick.note, pick.qty);
    const ok = await cart.addLine(
      { productId: t.product.id, productUnitId: t.unitId, qty: pick.qty, optionIds: pick.optionIds, note: pick.note, optionsChosen: true },
      t.gate,
    );
    if (ok) onAdded();
    return ok;
  };

  const dialog = Dialog ? (
    <Dialog
      open={target !== null}
      product={target?.product ?? null}
      unitPrice={target?.unitPrice ?? 0n}
      line={target?.line ?? null}
      onClose={() => setTarget(null)}
      onSubmit={submit}
    />
  ) : null;

  return { wants, open, edit: Dialog ? edit : undefined, dialog };
}
