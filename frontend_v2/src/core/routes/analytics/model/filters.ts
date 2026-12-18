import type { Scope } from "../../../lib/metrics";

// Analitik's filters (P7, the old report's cashier / product / customer
// filters): one cashier (Kasir), one product (Produk) and one customer
// (Pelanggan), in the address (?user= &product= &customer=) so a link can open
// the page narrowed. The event-fed metrics cannot narrow everything by
// everything (metric_iface supported_filters): Sales and Refunds take a
// cashier and a customer, Product sales a product and a cashier. So:
//   - a product and a customer never go together (picking one clears the
//     other: no metric answers both);
//   - with a product, Terjual / HPP / Profit come from the product's lines
//     (before the cart discount, no service fee), and the transactions and
//     the refunds cannot be narrowed (shown as "—");
//   - with a customer, the units and the Produk view cannot be narrowed (the
//     units show "—", Produk says why and offers to clear the filter).
// The page says which numbers a filter does not reach (the old report's rule:
// every number on screen answers the same question).

export interface AnaFilters {
  user: string;
  product: string;
  customer: string;
}

export const noFilters: AnaFilters = { user: "", product: "", customer: "" };

export type FilterName = keyof AnaFilters;

// readFilters reads them from the address; a product wins over a customer.
export function readFilters(get: (key: string) => string | null): AnaFilters {
  const product = get("product") ?? "";
  return { user: get("user") ?? "", product, customer: product ? "" : (get("customer") ?? "") };
}

// withFilter sets (or with "" clears) one filter; a product clears the
// customer and a customer the product.
export function withFilter(f: AnaFilters, name: FilterName, id: string): AnaFilters {
  const next = { ...f, [name]: id };
  if (id && name === "product") next.customer = "";
  if (id && name === "customer") next.product = "";
  return next;
}

export const filtersOn = (f: AnaFilters) => (f.user ? 1 : 0) + (f.product ? 1 : 0) + (f.customer ? 1 : 0);

// Basis says where the page's numbers come from under the filters, and which
// cannot be narrowed by them.
export interface Basis {
  // lines: sold / cost / profit from the product lines (a product is set).
  lines: boolean;
  // tx: the number of transactions answers the filters.
  tx: boolean;
  // units: the units sold answer the filters.
  units: boolean;
  // refunds: the refunds answer the filters.
  refunds: boolean;
  // products: the Produk view answers the filters.
  products: boolean;
}

export function basisOf(f: AnaFilters): Basis {
  return { lines: !!f.product, tx: !f.product, units: !f.customer, refunds: !f.product, products: !f.customer };
}

// limitsOf names what the filters on do not reach, for the note under the
// toolbar ("" keys = none).
export function limitsOf(f: AnaFilters): ("product" | "customer")[] {
  const out: ("product" | "customer")[] = [];
  if (f.product) out.push("product");
  if (f.customer) out.push("customer");
  return out;
}

// filterScope adds the filters to a period's scope.
export function filterScope(scope: Scope, f: AnaFilters): Scope {
  const out: Scope = { ...scope };
  if (f.user) out.user = f.user;
  if (f.product) out.product = f.product;
  if (f.customer) out.customer = f.customer;
  return out;
}

// setFilterParams writes the filters into the address, leaving its other
// parts (the view) alone.
export function setFilterParams(p: URLSearchParams, f: AnaFilters): URLSearchParams {
  const next = new URLSearchParams(p);
  for (const k of ["user", "product", "customer"] as const) {
    if (f[k]) next.set(k, f[k]);
    else next.delete(k);
  }
  return next;
}
