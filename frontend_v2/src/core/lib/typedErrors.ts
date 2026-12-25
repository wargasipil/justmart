import { createRegistry, type DescMessage, type Message } from "@bufbuild/protobuf";
import { ConnectError } from "@connectrpc/connect";

import { BackupServiceErrSchema } from "@gen/backup_iface/v1/backup_pb";
import { ConnectorServiceErrSchema } from "@gen/connector_iface/v1/connector_pb";
import { CommonErrSchema } from "@gen/error_iface/v1/error_pb";
import { FinanceServiceErrSchema } from "@gen/finance_iface/v1/finance_pb";
import { BatchServiceErrSchema } from "@gen/inventory_iface/v1/batch_pb";
import { CategoryServiceErrSchema } from "@gen/inventory_iface/v1/category_pb";
import { ModifierServiceErrSchema } from "@gen/inventory_iface/v1/modifier_pb";
import { PriceAgreementServiceErrSchema } from "@gen/inventory_iface/v1/price_agreement_pb";
import { ProductServiceErrSchema } from "@gen/inventory_iface/v1/product_pb";
import { SupplierServiceErrSchema } from "@gen/inventory_iface/v1/supplier_pb";
import { ProductPriceTierServiceErrSchema } from "@gen/inventory_iface/v1/product_price_tier_pb";
import { RecipeServiceErrSchema } from "@gen/inventory_iface/v1/recipe_pb";
import { ChannelServiceErrSchema } from "@gen/pos_iface/v1/channel_pb";
import { KitchenServiceErrSchema } from "@gen/pos_iface/v1/kitchen_pb";
import { SaleServiceErrSchema } from "@gen/pos_iface/v1/sale_pb";
import { ShiftServiceErrSchema } from "@gen/pos_iface/v1/shift_pb";
import { TableServiceErrSchema } from "@gen/pos_iface/v1/table_pb";
import { PrescriptionServiceErrSchema } from "@gen/prescription_iface/v1/prescription_pb";
import { PurchaseOrderServiceErrSchema } from "@gen/purchasing_iface/v1/order_pb";
import { PurchasePaymentServiceErrSchema } from "@gen/purchasing_iface/v1/payment_pb";
import { PurchaseReceiptServiceErrSchema } from "@gen/purchasing_iface/v1/receipt_pb";
import { PurchaseReturnServiceErrSchema } from "@gen/purchasing_iface/v1/return_pb";
import { SettingsServiceErrSchema } from "@gen/settings_iface/v1/settings_pb";
import { StocktakeServiceErrSchema } from "@gen/stocktake_iface/v1/stocktake_pb";
import { AuthServiceErrSchema } from "@gen/user_iface/v1/auth_pb";
import { UserServiceErrSchema } from "@gen/user_iface/v1/users_pb";
import { StockTransferServiceErrSchema } from "@gen/warehouse_iface/v1/transfer_pb";
import { TransferRequestServiceErrSchema } from "@gen/warehouse_iface/v1/transfer_request_pb";
import { WarehouseServiceErrSchema } from "@gen/warehouse_iface/v1/warehouse_pb";

import i18n, { appLang } from "./i18n";

// Typed errors (docs/errors.md). A refusal the server can explain arrives as a
// Connect ERROR DETAIL: CommonErr (not found, taken, an invalid field, ...) or
// a service's own <Service>Err, each a oneof `error` whose case carries the
// data. The text is serverErrors.<wrapper>.<case> in the shared locales
// (wrapper = message name minus "Err", lowerCamel: CommonErr -> "common",
// ProductServiceErr -> "productService"), its {{placeholders}} filled from the
// case's fields. A Go guard test fails when a case has no id/en text or a text
// names a field the message does not have.

// TYPED_ERRORS lists every wrapper the screens decode. A service migrated to
// typed errors adds its <Service>Err schema here (every service is, since E5).
export const TYPED_ERRORS: readonly DescMessage[] = [
  CommonErrSchema,
  ProductServiceErrSchema,
  SaleServiceErrSchema,
  ShiftServiceErrSchema,
  PrescriptionServiceErrSchema,
  // card E3: inventory
  BatchServiceErrSchema,
  StocktakeServiceErrSchema,
  StockTransferServiceErrSchema,
  TransferRequestServiceErrSchema,
  WarehouseServiceErrSchema,
  CategoryServiceErrSchema,
  PriceAgreementServiceErrSchema,
  ProductPriceTierServiceErrSchema,
  // card BF2: archiving a supplier with open bills / returns / credit
  SupplierServiceErrSchema,
  // card E4: purchasing and money
  PurchaseOrderServiceErrSchema,
  PurchaseReceiptServiceErrSchema,
  PurchaseReturnServiceErrSchema,
  PurchasePaymentServiceErrSchema,
  FinanceServiceErrSchema,
  // card E5: the rest (sign-in, users, settings, backup, printing, restaurant)
  AuthServiceErrSchema,
  UserServiceErrSchema,
  SettingsServiceErrSchema,
  BackupServiceErrSchema,
  ConnectorServiceErrSchema,
  TableServiceErrSchema,
  KitchenServiceErrSchema,
  ChannelServiceErrSchema,
  RecipeServiceErrSchema,
  ModifierServiceErrSchema,
];

const registry = createRegistry(...TYPED_ERRORS);

export interface TypedError {
  /** "common" | "productService" | ... */
  group: string;
  /** the oneof case, lowerCamel: "skuTaken", "invalidField" */
  case: string;
  /** the case message's fields (raw values, lowerCamel names) */
  values: Record<string, unknown>;
  /** the request field the error is about, lowerCamel ("unitPrice"), when the message names one */
  field?: string;
  /** InternalErr's reference, the code the user reads out to support */
  reference?: string;
}

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
export const camel = (s: string) => s.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());

type OneofHolder = { error?: { case?: string; value?: Message & Record<string, unknown> } };

// typedErrorOf reads one decoded detail; undefined for anything that is not a
// typed-error wrapper with a case set.
export function typedErrorOf(msg: Message): TypedError | undefined {
  const desc = registry.getMessage(msg.$typeName);
  if (!desc) return undefined;
  const oneof = (msg as unknown as OneofHolder).error;
  if (!oneof?.case || !oneof.value) return undefined;
  const values: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(oneof.value)) if (k !== "$typeName") values[k] = v;
  const field = typeof values.field === "string" && values.field ? camel(values.field) : undefined;
  const reference = typeof values.reference === "string" && values.reference ? values.reference : undefined;
  return { group: lowerFirst(desc.name.replace(/Err$/, "")), case: oneof.case, values, field, reference };
}

// typedErrors returns every typed error a failed call carries (normally one).
export function typedErrors(err: unknown): TypedError[] {
  if (!(err instanceof ConnectError)) return [];
  let found: Message[];
  try {
    found = err.findDetails(registry);
  } catch {
    return [];
  }
  return found.map(typedErrorOf).filter((x): x is TypedError => x != null);
}

// typedErrorFromMessages: the same, for typed errors carried inside a response
// (an import row's commonError / productError).
export function typedErrorFromMessages(...msgs: (Message | undefined)[]): TypedError | undefined {
  for (const m of msgs) {
    const te = m ? typedErrorOf(m) : undefined;
    if (te) return te;
  }
  return undefined;
}

function locale(): string {
  return appLang(i18n.language) === "en" ? "en-US" : "id-ID";
}

function bytes(n: number): string {
  const nf = new Intl.NumberFormat(locale(), { maximumFractionDigits: 1 });
  if (n >= 1 << 20) return `${nf.format(n / (1 << 20))} MB`;
  if (n >= 1 << 10) return `${nf.format(n / (1 << 10))} KB`;
  return `${nf.format(n)} B`;
}

// formatValue renders one field the way the app shows such a value: an
// entity / field word in the user's language, a record's `status`
// (COMPLETED, EXPIRED, ...) as serverErrors.statuses.<status>, money as Rupiah (a field named
// *Price / *Amount, minor units = whole Rupiah), a *Unix time as a date (a
// *MonthUnix as month + year), a Keuangan `kind` as serverErrors.kinds.<kind>,
// counts with the locale's grouping (a year never), lists joined.
function formatValue(name: string, v: unknown, te: TypedError): unknown {
  if (name === "entity") {
    const key = `serverErrors.entities.${typeof v === "string" && v ? camel(v) : "unknown"}`;
    const pick: string = i18n.exists(key) ? key : "serverErrors.entities.unknown";
    return i18n.t(pick);
  }
  if (name === "field") {
    const key = `serverErrors.fields.${typeof v === "string" && v ? camel(v) : "unknown"}`;
    const pick: string = i18n.exists(key) ? key : "serverErrors.fields.unknown";
    return i18n.t(pick);
  }
  // A lot without a batch number reads "lot —", never "lot " with a gap.
  if (name === "batchNumber" && v === "") return "—";
  if (name === "status" && typeof v === "string" && v) {
    const key = `serverErrors.statuses.${v.toLowerCase()}`;
    return i18n.exists(key) ? i18n.t(key) : v.toLowerCase();
  }
  // A Keuangan kind (INCOME, TRANSFER, ...; card E4) in words.
  if ((name === "kind" || /Kind$/.test(name)) && typeof v === "string" && v) {
    const key = `serverErrors.kinds.${v.toLowerCase()}`;
    return i18n.exists(key) ? i18n.t(key) : v.toLowerCase();
  }
  if (typeof v === "bigint" || typeof v === "number") {
    const n = Number(v);
    // A year is never grouped ("2026", not "2.026").
    if (te.values.field === "year" && (name === "min" || name === "max" || name === "value")) return String(n);
    if (te.values.rule === "max_bytes" && (name === "min" || name === "max")) return bytes(n);
    if (/(Price|Amount)$/.test(name)) {
      return new Intl.NumberFormat(locale(), { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(n);
    }
    if (/MonthUnix$/.test(name)) {
      return new Intl.DateTimeFormat(locale(), { month: "long", year: "numeric" }).format(new Date(n * 1000));
    }
    if (/Unix$/.test(name)) return new Intl.DateTimeFormat(locale(), { dateStyle: "medium" }).format(new Date(n * 1000));
    return new Intl.NumberFormat(locale()).format(n);
  }
  if (Array.isArray(v)) return v.join(", ");
  return v;
}

// formatTypedError is the sentence for one typed error, in the current
// language. InvalidFieldErr picks a `_<rule>` variant when there is one.
export function formatTypedError(te: TypedError): string {
  const values: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(te.values)) values[k] = formatValue(k, v, te);
  const key = `serverErrors.${te.group}.${te.case}`;
  if (!i18n.exists(key)) return i18n.t("errors.generic");
  const rule = typeof te.values.rule === "string" && te.values.rule ? te.values.rule : undefined;
  return i18n.t(key, { ...values, context: rule });
}
