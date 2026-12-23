import type { Ymd } from "@wargasipil/san-ui-kit";

// Resep: the list's quick chips, the status words, how much of a
// prescription was given, and the new/edit form with its checks and the
// request it makes. Pure functions over plain values, unit-tested.

export const RX_QUICKS = ["active", "done", "expired", "cancelled", "all"] as const;
export type RxQuick = (typeof RX_QUICKS)[number];

// The server's computed statuses (ListPrescriptions filters them in SQL).
const SERVER: Record<Exclude<RxQuick, "all">, string> = {
  active: "ACTIVE",
  done: "DISPENSED",
  expired: "EXPIRED",
  cancelled: "VOIDED",
};

export const statusOfQuick = (q: RxQuick): string => (q === "all" ? "" : SERVER[q]);

export function quickOfStatus(status: string): Exclude<RxQuick, "all"> {
  switch (status) {
    case "DISPENSED":
      return "done";
    case "EXPIRED":
      return "expired";
    case "VOIDED":
      return "cancelled";
    default:
      return "active";
  }
}

// rxTone maps a status to the kit's status colours.
const TONES = { active: "passed", done: "info", expired: "failed", cancelled: "pending" } as const;
export const rxTone = (q: Exclude<RxQuick, "all">) => TONES[q];

export interface RxItemLike {
  productId: string;
  prescribedQty: number;
  dispensedQty: number;
}

// givenOf counts the lines given in full ("2/3 item"), and the share for the
// progress bar.
export function givenOf(items: readonly RxItemLike[]): { given: number; total: number; share: number } {
  const total = items.length;
  const given = items.filter((i) => i.dispensedQty >= i.prescribedQty).length;
  return { given, total, share: total ? given / total : 0 };
}

// left lists the lines still owed, with how much is left of each.
export const leftOf = (items: readonly RxItemLike[]) =>
  items.filter((i) => i.dispensedQty < i.prescribedQty).map((i) => ({ productId: i.productId, left: i.prescribedQty - i.dispensedQty }));

// canEditRx: a prescription can be changed (Ubah) only while it is active and
// nothing of it was given yet; once a medicine went out at the till its lines
// are a record (UpdatePrescription refuses with prescription.already_dispensed).
// "given" is the reason Ubah is not offered.
export function canEditRx(r: { status: string; items: readonly RxItemLike[] }): { ok: boolean; given: boolean } {
  const given = r.items.some((i) => i.dispensedQty > 0);
  return { ok: r.status === "ACTIVE" && !given, given };
}

// ----- dates -----

export const DEFAULT_VALID_DAYS = 90;

const pad = (n: number) => String(n).padStart(2, "0");
export const isoOf = (d: Ymd) => `${d.year}-${pad(d.month)}-${pad(d.day)}`;
export function ymdOfIso(iso: string): Ymd | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) } : null;
}
export const addDays = (d: Ymd, n: number): Ymd => {
  const x = new Date(d.year, d.month - 1, d.day + n);
  return { year: x.getFullYear(), month: x.getMonth() + 1, day: x.getDate() };
};
const dayNo = (d: Ymd) => Date.UTC(d.year, d.month - 1, d.day) / 86_400_000;
export const compareDays = (a: Ymd, b: Ymd) => dayNo(a) - dayNo(b);

// ----- the form -----

export interface FormLine {
  key: number;
  productId: string;
  productName: string;
  unit: string;
  qty: string;
  use: string;
}

export interface RxForm {
  customerId: string;
  customerName: string;
  doctor: string;
  age: string;
  weight: string;
  allergy: string;
  issued: Ymd;
  until: Ymd;
  // untilSet: Berlaku hingga was picked, so it no longer follows Terbit.
  untilSet: boolean;
  fee: number | null;
  note: string;
  lines: FormLine[];
}

export const emptyLine = (key: number): FormLine => ({ key, productId: "", productName: "", unit: "", qty: "", use: "" });

export const newForm = (today: Ymd, patient?: { id: string; name: string }): RxForm => ({
  customerId: patient?.id ?? "",
  customerName: patient?.name ?? "",
  doctor: "",
  age: "",
  weight: "",
  allergy: "",
  issued: today,
  until: addDays(today, DEFAULT_VALID_DAYS),
  untilSet: false,
  fee: null,
  note: "",
  lines: [emptyLine(1)],
});

// withIssued moves Terbit; Berlaku hingga follows it (90 days later) until it
// was picked.
export const withIssued = (f: RxForm, issued: Ymd): RxForm => ({
  ...f,
  issued,
  until: f.untilSet ? f.until : addDays(issued, DEFAULT_VALID_DAYS),
});

// addProduct puts a product on the first empty line, else a new line; a
// product already on the form is not added twice.
export function addProduct(f: RxForm, p: { id: string; name: string; unit: string }): RxForm {
  if (f.lines.some((l) => l.productId === p.id)) return f;
  const empty = f.lines.find((l) => !l.productId);
  const fill = (l: FormLine): FormLine => ({ ...l, productId: p.id, productName: p.name, unit: p.unit });
  if (empty) return { ...f, lines: f.lines.map((l) => (l.key === empty.key ? fill(l) : l)) };
  const key = Math.max(0, ...f.lines.map((l) => l.key)) + 1;
  return { ...f, lines: [...f.lines, fill(emptyLine(key))] };
}

export interface RxErrors {
  customer?: boolean;
  doctor?: boolean;
  until?: boolean;
  noLines?: boolean;
  lines: Record<number, { product?: boolean; qty?: boolean }>;
}

const wholeFromOne = (v: string) => /^\d+$/.test(v.trim()) && Number(v) >= 1;

// checkRx: the patient and the doctor, Berlaku hingga after Terbit, at least
// one medicine, each with a whole quantity from 1. Empty lines are left out.
export function checkRx(f: RxForm): RxErrors {
  const e: RxErrors = { lines: {} };
  if (!f.customerId) e.customer = true;
  if (!f.doctor.trim()) e.doctor = true;
  if (compareDays(f.until, f.issued) <= 0) e.until = true;
  const filled = f.lines.filter((l) => l.productId || l.qty.trim() || l.use.trim());
  if (filled.length === 0) e.noLines = true;
  for (const l of filled) {
    const le: { product?: boolean; qty?: boolean } = {};
    if (!l.productId) le.product = true;
    if (!wholeFromOne(l.qty)) le.qty = true;
    if (le.product || le.qty) e.lines[l.key] = le;
  }
  return e;
}

// rxErrorsOfServerField puts a refused save's typed field (docs/errors.md,
// lowerCamel: "customerId", "issuerName", "expiresAt", ...) on the form's own
// input, so a server refusal marks the same field the form checks itself.
// An unknown or absent field marks nothing (the toast says it).
export function rxErrorsOfServerField(field: string | undefined): RxErrors {
  const e: RxErrors = { lines: {} };
  switch (field) {
    case "customerId":
      e.customer = true;
      break;
    case "issuerName":
      e.doctor = true;
      break;
    case "issuedAt":
    case "expiresAt":
      e.until = true;
      break;
    case "prescriptionItems":
    case "items":
      e.noLines = true;
      break;
  }
  return e;
}

export const patientErrors = (e: RxErrors) => [e.customer, e.doctor, e.until].filter(Boolean).length;
export const lineErrors = (e: RxErrors) =>
  (e.noLines ? 1 : 0) + Object.values(e.lines).reduce((n, l) => n + (l.product ? 1 : 0) + (l.qty ? 1 : 0), 0);

// requestOf is the Create/UpdatePrescription body of a checked form.
export function requestOf(f: RxForm) {
  return {
    customerId: f.customerId,
    issuerName: f.doctor.trim(),
    issuedAt: isoOf(f.issued),
    expiresAt: isoOf(f.until),
    note: f.note.trim(),
    biayaJasa: BigInt(Math.max(0, f.fee ?? 0)),
    patientAge: f.age.trim() ? Number(f.age) : 0,
    patientWeight: f.weight.trim(),
    patientAllergy: f.allergy.trim(),
    items: f.lines
      .filter((l) => l.productId)
      .map((l) => ({ productId: l.productId, prescribedQty: Number(l.qty), dosageInstructions: l.use.trim(), note: "" })),
  };
}

export interface RxLike {
  customerId: string;
  customerName: string;
  issuerName: string;
  issuedAt: string;
  expiresAt: string;
  note: string;
  biayaJasa: bigint;
  patientAge: number;
  patientWeight: string;
  patientAllergy: string;
  items: readonly { productId: string; prescribedQty: number; dosageInstructions: string }[];
}

// formOf fills the form from a saved prescription (edit), with the products'
// names and units.
export function formOf(rx: RxLike, products: ReadonlyMap<string, { name: string; unit: string }>, today: Ymd): RxForm {
  const issued = ymdOfIso(rx.issuedAt) ?? today;
  const until = ymdOfIso(rx.expiresAt) ?? addDays(issued, DEFAULT_VALID_DAYS);
  const lines = rx.items.map((it, i) => ({
    key: i + 1,
    productId: it.productId,
    productName: products.get(it.productId)?.name ?? "",
    unit: products.get(it.productId)?.unit ?? "",
    qty: String(it.prescribedQty),
    use: it.dosageInstructions,
  }));
  return {
    customerId: rx.customerId,
    customerName: rx.customerName,
    doctor: rx.issuerName,
    age: rx.patientAge ? String(rx.patientAge) : "",
    weight: rx.patientWeight,
    allergy: rx.patientAllergy,
    issued,
    until,
    untilSet: compareDays(until, addDays(issued, DEFAULT_VALID_DAYS)) !== 0,
    fee: rx.biayaJasa > 0n ? Number(rx.biayaJasa) : null,
    note: rx.note,
    lines: lines.length ? lines : [emptyLine(1)],
  };
}
