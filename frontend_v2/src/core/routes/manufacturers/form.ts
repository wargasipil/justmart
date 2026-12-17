import type { Manufacturer } from "@gen/inventory_iface/v1/manufacturer_pb";

// The add / edit form's logic: reading the fields and the checks answered next
// to each field. The server checks again (manufacturer.required / code_taken /
// name_taken); those answers land on the same fields.

export const fields = ["code", "name", "phone", "contactEmail", "address", "note"] as const;
export type Field = (typeof fields)[number];
export type MfForm = Record<Field, string>;
// An error is the translated sentence shown under the field.
export type FormErrors = Partial<Record<Field, string>>;

export function readForm(data: FormData): MfForm {
  const get = (f: Field) => String(data.get(f) ?? "").trim();
  return Object.fromEntries(fields.map((f) => [f, get(f)])) as MfForm;
}

export function formOf(m: Manufacturer | undefined): MfForm {
  return {
    code: m?.code ?? "",
    name: m?.name ?? "",
    phone: m?.phone ?? "",
    contactEmail: m?.contactEmail ?? "",
    address: m?.address ?? "",
    note: m?.note ?? "",
  };
}

const CODE = /^[A-Za-z0-9-]+$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^[0-9 +()-]+$/;

type T = (key: string) => string;

// checkForm: code and name are required (the server makes no code itself),
// the code is letters/digits/dashes, email and phone look right when given.
export function checkForm(form: MfForm, t: T): FormErrors {
  const errors: FormErrors = {};
  if (form.code === "") errors.code = t("validation.required");
  else if (!CODE.test(form.code)) errors.code = t("v2.manufacturers.form.codeFormat");
  if (form.name === "") errors.name = t("validation.required");
  if (form.contactEmail !== "" && !EMAIL.test(form.contactEmail)) errors.contactEmail = t("validation.email");
  if (form.phone !== "" && !PHONE.test(form.phone)) errors.phone = t("v2.manufacturers.form.phone");
  return errors;
}

// fieldOf maps the server catalog's field name onto this form's inputs.
export function fieldOf(field: string | undefined): Field | undefined {
  if (field === "email") return "contactEmail";
  return (fields as readonly string[]).includes(field ?? "") ? (field as Field) : undefined;
}

export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? "").slice(0, 2);
  return letters.toUpperCase();
}
