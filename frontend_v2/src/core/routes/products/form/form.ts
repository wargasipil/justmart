import type { MessageInitShape } from "@bufbuild/protobuf";

import type { Category } from "@gen/inventory_iface/v1/category_pb";
import {
  ExpiryDefault,
  ProductKind,
  type Product,
  CreateProductRequestSchema,
  ProductUnitInputSchema,
  UpdateProductRequestSchema,
} from "@gen/inventory_iface/v1/product_pb";

import { needsRx } from "../categories";

// The add / edit product page's values: one object for the whole page (kit
// example form.ts), mapped onto CreateProduct / UpdateProduct. The checks are
// in checks.ts.

// UnitLine is one LARGER unit (box, strip...): `factor` base units each, its
// own sell price. The base unit is the form's baseUnit + basePrice. id is the
// saved unit's id ("" = new); sellable/purchasable are kept as saved.
export interface UnitLine {
  key: number;
  id: string;
  name: string;
  factor: string;
  price: number | null;
  sellable: boolean;
  purchasable: boolean;
}

export interface ProductForm {
  name: string;
  sku: string;
  // a group's or sub-category's id; "" = none.
  categoryId: string;
  baseUnit: string;
  basePrice: number | null;
  units: UnitLine[];
  // pharmacy mode only; follows the category until the user flips it (rxSet).
  rx: boolean;
  rxSet: boolean;
  expiryDefault: ExpiryDefault;
  expiryMonths: string;
  // the approved pabrik list; primaryMaker is one of them ("" when empty).
  makers: string[];
  primaryMaker: string;
  // ITEM (sold at the till) or INGREDIENT (bahan baku: never sold, so its
  // sell price may stay empty). Kept from the product on an edit.
  kind: ProductKind;
}

// The picture is kept beside the form (a File does not compare or copy).
export interface PhotoState {
  file: File | null;
  // data URL of the picked file, for the preview.
  preview: string;
  // the saved picture is to be deleted.
  removed: boolean;
}

export const noPhoto: PhotoState = { file: null, preview: "", removed: false };

export const sections = ["info", "units", "makers", "expiry"] as const;
export type SectionId = (typeof sections)[number];

export function emptyForm(kind: ProductKind = ProductKind.ITEM): ProductForm {
  return {
    name: "",
    sku: "",
    categoryId: "",
    baseUnit: "",
    basePrice: null,
    units: [],
    rx: false,
    rxSet: false,
    expiryDefault: ExpiryDefault.MANUAL,
    expiryMonths: "",
    makers: [],
    primaryMaker: "",
    kind,
  };
}

// formOf fills the edit page from a product (its ACTIVE larger units only).
export function formOf(p: Product, categories: readonly Category[]): ProductForm {
  return {
    name: p.name,
    sku: p.sku,
    categoryId: p.categoryId,
    baseUnit: p.unit,
    basePrice: Number(p.unitPrice),
    units: p.units
      .filter((u) => !u.isBase && u.active)
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((u, i) => ({
        key: i + 1,
        id: u.id,
        name: u.name,
        factor: String(u.factor),
        price: Number(u.sellPrice),
        sellable: u.sellable,
        purchasable: u.purchasable,
      })),
    rx: p.prescriptionRequired,
    rxSet: p.prescriptionRequired !== needsRx(categories, p.categoryId),
    expiryDefault: p.expiryDefault === ExpiryDefault.UNSPECIFIED ? ExpiryDefault.MANUAL : p.expiryDefault,
    expiryMonths: p.expiryDefaultMonths > 0 ? String(p.expiryDefaultMonths) : "",
    makers: [...p.manufacturerIds],
    primaryMaker: p.manufacturerId,
    kind: p.kind === ProductKind.INGREDIENT ? ProductKind.INGREDIENT : ProductKind.ITEM,
  };
}

// withCategory picks a category; in pharmacy mode the prescription switch
// follows the category's rule unless the user set it himself.
export function withCategory(f: ProductForm, categoryId: string, categories: readonly Category[], pharmacy: boolean): ProductForm {
  const rx = pharmacy && !f.rxSet ? needsRx(categories, categoryId) : f.rx;
  return { ...f, categoryId, rx };
}

export function addUnit(f: ProductForm): ProductForm {
  const key = Math.max(0, ...f.units.map((u) => u.key)) + 1;
  const line: UnitLine = { key, id: "", name: "", factor: "", price: null, sellable: true, purchasable: true };
  return { ...f, units: [...f.units, line] };
}

export const removeUnit = (f: ProductForm, key: number): ProductForm => ({ ...f, units: f.units.filter((u) => u.key !== key) });

export function changeUnit(f: ProductForm, key: number, change: Partial<Omit<UnitLine, "key">>): ProductForm {
  return { ...f, units: f.units.map((u) => (u.key === key ? { ...u, ...change } : u)) };
}

export const sameForm = (a: ProductForm, b: ProductForm) => JSON.stringify(a) === JSON.stringify(b);

// wholeNumber reads a typed count ("10", "1.000"): null when it is not one.
export function wholeNumber(text: string): number | null {
  const plain = text.trim().replace(/[.\s]/g, "");
  return /^\d+$/.test(plain) ? Number(plain) : null;
}

const months = (f: ProductForm) => (f.expiryDefault === ExpiryDefault.MONTHS ? (wholeNumber(f.expiryMonths) ?? 0) : 0);

function unitInputs(f: ProductForm): MessageInitShape<typeof ProductUnitInputSchema>[] {
  return f.units.map((u, i) => ({
    id: u.id,
    name: u.name.trim(),
    factor: BigInt(wholeNumber(u.factor) ?? 0),
    sellPrice: BigInt(u.price ?? 0),
    isBase: false,
    sellable: u.sellable,
    purchasable: u.purchasable,
    sortOrder: i + 1,
    active: true,
  }));
}

// The fields Create and Update share, as a plain object (a MessageInitShape
// may also be a built message, which cannot be spread into another request).
function productFields(f: ProductForm) {
  return {
    sku: f.sku.trim(),
    name: f.name.trim(),
    unit: f.baseUnit.trim(),
    unitPrice: BigInt(f.basePrice ?? 0),
    prescriptionRequired: f.rx,
    units: unitInputs(f),
    manufacturerId: f.primaryMaker,
    expiryDefault: f.expiryDefault,
    expiryDefaultMonths: months(f),
    categoryId: f.categoryId,
    kind: f.kind,
  };
}

export function createRequest(f: ProductForm): MessageInitShape<typeof CreateProductRequestSchema> {
  return productFields(f);
}

// UpdateProduct is a full replace; category_id is optional on the wire and
// always sent from here ("" clears it).
export function updateRequest(id: string, f: ProductForm): MessageInitShape<typeof UpdateProductRequestSchema> {
  return { id, ...productFields(f) };
}
