// The Aset tetap forms' own checks and the live depreciation preview. The
// server checks the same again (finance.asset_name_required,
// finance.asset_life_invalid, finance.asset_residual_invalid, ...) and its
// answers land on the same fields. Pure functions, unit-tested.

// FieldError is a text key under v2.fixedAssets.err.* with its values.
export interface FieldError {
  key: string;
  vars?: Record<string, string | number>;
}

// PAID_BY_OWNER is the "paid from" choice of an asset the owner paid for
// himself (no money account; it becomes capital).
export const PAID_BY_OWNER = "";

export interface AssetForm {
  name: string;
  category: string;
  // day: "YYYY-MM-DD" (the purchase day); null = not chosen.
  day: string | null;
  cost: number | null;
  // life: useful life in months.
  life: number | null;
  residual: number | null;
  // account: a money account id, PAID_BY_OWNER, or null (not chosen yet).
  account: string | null;
  note: string;
}

export type AssetField = "name" | "day" | "cost" | "life" | "residual" | "account";
export type AssetErrors = Partial<Record<AssetField, FieldError>>;

export const NAME_MAX = 100;
// LIFE_MAX: 100 years, far beyond any shop asset.
export const LIFE_MAX = 1200;

// checkAsset: a name, a purchase day, a cost above 0, a useful life of 1 to
// 1200 whole months, a residual value from 0 up to (not including) the cost,
// and where the money came from. `edit` checks only what an edit can change
// (name, life, residual; cost and day are money already booked).
export function checkAsset(form: AssetForm, edit = false): AssetErrors {
  const errors: AssetErrors = {};
  const name = form.name.trim();
  if (!name) errors.name = { key: "nameRequired" };
  else if ([...name].length > NAME_MAX) errors.name = { key: "nameTooLong", vars: { max: NAME_MAX } };
  if (!edit) {
    if (!form.day) errors.day = { key: "dayRequired" };
    if (form.cost === null || form.cost <= 0) errors.cost = { key: "costRequired" };
    if (form.account === null) errors.account = { key: "accountRequired" };
  }
  if (form.life === null || !Number.isInteger(form.life) || form.life <= 0) errors.life = { key: "lifeInvalid" };
  else if (form.life > LIFE_MAX) errors.life = { key: "lifeTooLong", vars: { max: LIFE_MAX } };
  const residual = form.residual ?? 0;
  if (residual < 0) errors.residual = { key: "residualNegative" };
  else if (form.cost !== null && form.cost > 0 && residual >= form.cost) errors.residual = { key: "residualTooHigh" };
  return errors;
}

// monthlyPreview is "Penyusutan per bulan" while the form is filled in:
// floor((cost − residual) / life), as the server charges every month but the
// last (which takes the rounding). null while it cannot be worked out.
export function monthlyPreview(cost: number | null, residual: number | null, life: number | null): number | null {
  if (cost === null || cost <= 0 || life === null || !Number.isInteger(life) || life <= 0) return null;
  const r = residual ?? 0;
  if (r < 0 || r >= cost) return null;
  return Math.floor((cost - r) / life);
}

// ----- Lepas aset -----

export interface DisposeForm {
  day: string | null;
  // amount: the money received (0 = scrapped).
  amount: number | null;
  account: string | null;
  note: string;
}
export type DisposeErrors = Partial<Record<"day" | "amount" | "account", FieldError>>;

// checkDispose: a day on or after the purchase day, an amount not below 0,
// and an account when money came in.
export function checkDispose(form: DisposeForm, purchaseDay: string): DisposeErrors {
  const errors: DisposeErrors = {};
  if (!form.day) errors.day = { key: "dayRequired" };
  else if (form.day < purchaseDay) errors.day = { key: "beforePurchase" };
  const amount = form.amount ?? 0;
  if (amount < 0) errors.amount = { key: "amountNegative" };
  if (amount > 0 && !form.account) errors.account = { key: "accountRequired" };
  return errors;
}

// disposalResult is the gain (+) or loss (−) of a disposal: money received
// minus the book value.
export const disposalResult = (amount: number | null, bookValue: number) => (amount ?? 0) - bookValue;

export const hasErrors = (e: object) => Object.values(e).some(Boolean);
