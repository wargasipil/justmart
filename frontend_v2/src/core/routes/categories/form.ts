import type { TFunction } from "i18next";

import type { Category } from "@gen/inventory_iface/v1/category_pb";

import { subsOf } from "./tree";

// The add / edit category form's logic: reading the fields and the checks
// answered next to each field. Only two levels exist: a parent must be a
// group, and a group that has sub-categories stays a group. The server checks
// the same again (category.* tokens land on the same fields).

export const fields = ["name", "parent", "note", "foodCostTarget"] as const;
export type Field = (typeof fields)[number];

export interface CatForm {
  name: string;
  // parent is a group's id, or "" for a group.
  parent: string;
  note: string;
  rx: boolean;
  // foodCostTarget: the food cost target in percent as typed ("35", "" =
  // none); only asked where the pack has recipes (features.recipes).
  foodCostTarget: string;
}

export type FormErrors = Partial<Record<Field, string>>;

export const NAME_MAX = 80;
export const NOTE_MAX = 200;

export function readForm(data: FormData): CatForm {
  const get = (f: string) => String(data.get(f) ?? "").trim();
  return { name: get("name"), parent: get("parent"), note: get("note"), rx: data.get("rx") !== null, foodCostTarget: get("foodCostTarget").replace(",", ".") };
}

export const formOf = (c: Category): CatForm => ({
  name: c.name,
  parent: c.parentId,
  note: c.note,
  rx: c.prescriptionOnly,
  foodCostTarget: c.foodCostTargetBp > 0 ? String(c.foodCostTargetBp / 100) : "",
});

// targetBp reads the typed percent as basis points (0 = none); NaN when it
// is not a number from 0 to 100.
export function targetBp(typed: string): number {
  if (typed.trim() === "") return 0;
  const n = Number(typed);
  if (!Number.isFinite(n) || n < 0 || n > 100) return Number.NaN;
  return Math.round(n * 100);
}

const same = (a: string, b: string) => a.localeCompare(b, "id", { sensitivity: "base" }) === 0;

type T = TFunction;

// checkForm: a name (at most 80), not used by another active category under
// the same parent; a note of at most 200; a parent that is an active group.
export function checkForm(form: CatForm, list: readonly Category[], t: T, editing?: Category): FormErrors {
  const errors: FormErrors = {};
  if (form.name === "") errors.name = t("serverErrors.category.required");
  else if (form.name.length > NAME_MAX) errors.name = t("serverErrors.category.nameTooLong");
  else {
    // A taken name names the category that has it, like the server's TakenErr.
    const other = list.find((c) => c.active && c.id !== editing?.id && c.parentId === form.parent && same(c.name, form.name));
    if (other) {
      errors.name = t("serverErrors.common.taken", {
        field: t("serverErrors.fields.name"),
        value: form.name,
        otherName: other.name,
      });
    }
  }
  if (form.note.length > NOTE_MAX) errors.note = t("serverErrors.category.noteTooLong");
  if (Number.isNaN(targetBp(form.foodCostTarget))) errors.foodCostTarget = t("serverErrors.category.foodCostTargetInvalid");
  if (form.parent !== "") {
    const p = list.find((c) => c.id === form.parent && c.active);
    if (!p || p.parentId !== "" || p.id === editing?.id) errors.parent = t("serverErrors.category.parentNotGroup");
    else if (editing && subsOf(list, editing.id).length > 0) errors.parent = t("serverErrors.category.groupHasSubcategories");
  }
  return errors;
}

// fieldOf maps the server catalog's field name onto this form's inputs.
export function fieldOf(field: string | undefined): Field | undefined {
  return (fields as readonly string[]).includes(field ?? "") ? (field as Field) : undefined;
}
