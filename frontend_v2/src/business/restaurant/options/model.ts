import type { MenuOptionGroup } from "@gen/inventory_iface/v1/modifier_pb";
import type { SaleItemOption } from "@gen/pos_iface/v1/sale_pb";

// The options dialog's rules as pure functions (card R6, mockup
// resto_mod_1): what is picked to start with, how a tap changes the picks,
// what a group still needs, the live price, and the kitchen note's quick
// chips. The server checks the same rules again at AddItem; these only shape
// the screen. Unit-tested.

// Picks: the option ids picked, per group id.
export type Picks = Record<string, string[]>;

// initialPicks: a line being changed starts from its own options (by id, an
// option deleted since is dropped); a new line from each group's defaults
// that are not sold out.
export function initialPicks(groups: readonly MenuOptionGroup[], line?: readonly SaleItemOption[] | null): Picks {
  const out: Picks = {};
  const fromLine = line ? new Set(line.map((o) => o.optionId).filter(Boolean)) : null;
  for (const g of groups) {
    out[g.id] = g.options.filter((o) => (fromLine ? fromLine.has(o.id) : o.isDefault && !o.soldOut)).map((o) => o.id);
  }
  return out;
}

// single: a group that takes one pick shows as a choice of one.
export const single = (g: Pick<MenuOptionGroup, "maxSelect">) => g.maxSelect <= 1;

// toggle: a tap on an option. A pick-one group swaps to it (a tap on the
// picked one clears it, unless the group is required); a multi group adds it
// while under its maximum, or takes it off.
export function toggle(picks: Picks, g: MenuOptionGroup, optionId: string): Picks {
  const cur = picks[g.id] ?? [];
  const on = cur.includes(optionId);
  let next: string[];
  if (single(g)) next = on ? (g.required ? cur : []) : [optionId];
  else if (on) next = cur.filter((id) => id !== optionId);
  else if (cur.length >= g.maxSelect) next = cur;
  else next = [...cur, optionId];
  return { ...picks, [g.id]: next };
}

// canPick: whether a tap would pick it (sold out never; a full multi group
// takes no more until one is taken off).
export function canPick(picks: Picks, g: MenuOptionGroup, optionId: string): boolean {
  const o = g.options.find((x) => x.id === optionId);
  if (!o || o.soldOut) return false;
  const cur = picks[g.id] ?? [];
  if (cur.includes(optionId) || single(g)) return true;
  return cur.length < g.maxSelect;
}

// missing: the required groups with no pick yet, in order.
export const missing = (groups: readonly MenuOptionGroup[], picks: Picks) =>
  groups.filter((g) => g.required && (picks[g.id]?.length ?? 0) === 0);

// pickedIds: every pick, in group then option order (what AddItem gets).
export function pickedIds(groups: readonly MenuOptionGroup[], picks: Picks): string[] {
  const out: string[] = [];
  for (const g of groups) {
    const cur = new Set(picks[g.id] ?? []);
    for (const o of g.options) if (cur.has(o.id)) out.push(o.id);
  }
  return out;
}

// unitPrice: the dish's price plus every picked option's price.
export function unitPrice(base: bigint, groups: readonly MenuOptionGroup[], picks: Picks): bigint {
  let sum = base;
  for (const g of groups) {
    const cur = new Set(picks[g.id] ?? []);
    for (const o of g.options) if (cur.has(o.id)) sum += o.priceDelta;
  }
  return sum;
}

// MAX_CHIPS: quick notes under the note field.
export const MAX_CHIPS = 6;

// chipsOf: the shop's own notes first (most typed), then the built-in
// examples, no repeats (any case), at most MAX_CHIPS.
export function chipsOf(used: readonly string[], examples: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const c of [...used, ...examples]) {
    const n = c.trim();
    const k = n.toLowerCase();
    if (!n || seen.has(k)) continue;
    seen.add(k);
    out.push(n);
    if (out.length >= MAX_CHIPS) break;
  }
  return out;
}

const parts = (note: string) =>
  note
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

// hasChip: the note already says it.
export const hasChip = (note: string, chip: string) => parts(note).some((p) => p.toLowerCase() === chip.toLowerCase());

// tapChip: a quick note is added to the note ("tanpa bawang, pisah saus"),
// or taken out again when it is there.
export function tapChip(note: string, chip: string): string {
  const cur = parts(note);
  const k = chip.toLowerCase();
  if (cur.some((p) => p.toLowerCase() === k)) return cur.filter((p) => p.toLowerCase() !== k).join(", ");
  return [...cur, chip].join(", ");
}

// MAX_NOTE: the server's bound on a kitchen note (common.MaxNoteLen).
export const MAX_NOTE = 140;

// ruleOf: what a group's header says: Wajib or not, and pick one / up to N.
export function ruleOf(g: Pick<MenuOptionGroup, "required" | "maxSelect">): { required: boolean; key: "one" | "upTo"; max: number } {
  return { required: g.required, key: single(g) ? "one" : "upTo", max: g.maxSelect };
}
