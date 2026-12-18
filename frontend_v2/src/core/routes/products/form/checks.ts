import { ExpiryDefault, ProductKind } from "@gen/inventory_iface/v1/product_pb";

import { type ProductForm, type SectionId, wholeNumber } from "./form";

// The checks of the add / edit page, answered next to each field (the server
// checks again; its refusals land on the same fields, see save.ts):
// - Information: a name and a SKU (the server needs both).
// - Units & prices: the base unit's name and price; every larger unit named
//   once (base included), holding a whole number >= 2 of the base unit, with
//   a price. A pack cheaper per base unit than the base price is NOT refused
//   (the kit's "cheaper than n x" check): bulk packs are often discounted.
// - Expiry: 1..120 months when pre-filling by months (as the server).

// A field's answer: a text key (+ vars) of ours, or a sentence the server
// already translated.
export type FieldError = { key: string; vars?: Record<string, unknown> } | { text: string };

// FormErrors maps a field to its answer: "name", "sku", "category", "base.name",
// "base.price", "unit.<key>.name" / ".factor" / ".price", "expiryMonths".
export type FormErrors = Record<string, FieldError>;

export function sectionOf(field: string): SectionId {
  if (field.startsWith("unit.") || field.startsWith("base.")) return "units";
  if (field === "expiryMonths") return "expiry";
  if (field === "makers") return "makers";
  return "info";
}

export function errorsIn(errors: FormErrors, section: SectionId): number {
  return Object.keys(errors).filter((f) => sectionOf(f) === section).length;
}

const same = (a: string, b: string) => a.trim().localeCompare(b.trim(), "id", { sensitivity: "base" }) === 0;
const err = (key: string, vars?: Record<string, unknown>): FieldError => ({ key: `v2.products.err.${key}`, vars });

export function checkForm(f: ProductForm): FormErrors {
  const errors: FormErrors = {};
  if (f.name.trim() === "") errors.name = err("nameRequired");
  if (f.sku.trim() === "") errors.sku = err("skuRequired");
  if (f.baseUnit.trim() === "") errors["base.name"] = err("unitRequired");
  // An ingredient is never sold: no sell price is asked for.
  const priced = f.kind !== ProductKind.INGREDIENT;
  if (priced && f.basePrice === null) errors["base.price"] = err("priceRequired");
  f.units.forEach((u, i) => {
    const at = `unit.${u.key}`;
    const before = [f.baseUnit, ...f.units.slice(0, i).map((v) => v.name)];
    if (u.name.trim() === "") errors[`${at}.name`] = err("unitRequired");
    else if (before.some((n) => n.trim() !== "" && same(n, u.name))) errors[`${at}.name`] = err("unitTwice");
    const n = wholeNumber(u.factor);
    if (n === null || n < 2) errors[`${at}.factor`] = err("factor");
    if (priced && u.price === null) errors[`${at}.price`] = err("priceRequired");
  });
  if (f.expiryDefault === ExpiryDefault.MONTHS) {
    const m = wholeNumber(f.expiryMonths);
    if (m === null || m < 1 || m > 120) errors.expiryMonths = { key: "serverErrors.product.expiryMonthsInvalid" };
  }
  return errors;
}

// The server's field names (the shared token catalog) onto this form's.
const SERVER_FIELDS: Record<string, string> = {
  sku: "sku",
  name: "name",
  unitPrice: "base.price",
  expiryDefaultMonths: "expiryMonths",
  categoryId: "category",
};

export const formFieldOf = (serverField: string | undefined) => (serverField ? SERVER_FIELDS[serverField] : undefined);
