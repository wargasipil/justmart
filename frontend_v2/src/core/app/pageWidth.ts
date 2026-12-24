// How wide a detail or DOCUMENT page is on a desktop (a product, a supplier,
// an order, a restock order, a transfer, a shift report ...): the whole width
// beside the menu (San's v2.0.0 feedback, card FB1: the kit's "detail" width,
// 960 px centred, left most of a wide screen empty). Forms keep the kit's
// reading width ("detail" / "form"): a wide input is harder to read, not
// easier. Phones are full width either way.
//
// One constant, so the day the kit changes its own "detail" width this file is
// the only place to switch back to it.
export const DOCUMENT_WIDTH = "full" as const;
