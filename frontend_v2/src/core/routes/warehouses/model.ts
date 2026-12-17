import type { Warehouse, WarehouseStats } from "@gen/warehouse_iface/v1/warehouse_pb";

// The warehouse screens' rules as plain data: the stats -> row join, what a
// warehouse's "Perhatian" cell says and how loud, when it may be archived, and
// the add / edit form's checks. Tested in model.test.ts (@WAREHOUSE-10..).

// The figures the screens use from ListWarehouseStats (int64 value as bigint).
export type Stats = Pick<WarehouseStats, "productCount" | "stockValue" | "lowStockCount" | "expiringSoonCount" | "expiredCount">;

export interface WarehouseRow {
  w: Warehouse;
  // undefined while the stats load, or when the server sent none for it.
  stats?: Stats;
}

// joinStats pairs each warehouse of the page with its figures by id (one
// ListWarehouseStats call for the page's ids), in the page's order.
export function joinStats(warehouses: readonly Warehouse[], stats: readonly WarehouseStats[] | undefined): WarehouseRow[] {
  const byId = new Map((stats ?? []).map((s) => [s.warehouseId, s]));
  return warehouses.map((w) => ({ w, stats: byId.get(w.id) }));
}

export type AttentionLevel = "ok" | "warning" | "danger";
export type AttentionPart = "expired" | "low" | "soon";

export interface Attention {
  level: AttentionLevel;
  // what to say, the loudest first; empty = all fine.
  parts: { key: AttentionPart; n: number }[];
}

// attentionOf: expired lots make it red (they must be written off), low
// stock or lots expiring within 90 days amber, nothing = "Stok aman".
export function attentionOf(s: Stats | undefined): Attention {
  if (!s) return { level: "ok", parts: [] };
  const parts = (
    [
      { key: "expired", n: s.expiredCount },
      { key: "low", n: s.lowStockCount },
      { key: "soon", n: s.expiringSoonCount },
    ] as const
  ).filter((p) => p.n > 0);
  const level: AttentionLevel = s.expiredCount > 0 ? "danger" : parts.length > 0 ? "warning" : "ok";
  return { level, parts: parts.map((p) => ({ ...p })) };
}

// attentionText words it: "6 menipis · 2 kedaluwarsa" (t gets the part's key
// and its number); all fine = the "ok" text.
export function attentionText(a: Attention, t: (key: AttentionPart | "ok", n: number) => string): string {
  if (a.parts.length === 0) return t("ok", 0);
  return a.parts.map((p) => t(p.key, p.n)).join(" · ");
}

export type ArchiveBlock = "main" | "archived" | "stock" | null;

// archiveBlock says why a warehouse cannot be archived: the main one (the
// server refuses it too), one already archived, or one still holding stock
// (move it out first; the kit rule). null = may be archived.
export function archiveBlock(w: Warehouse, s: Stats | undefined): ArchiveBlock {
  if (w.isDefault) return "main";
  if (!w.active) return "archived";
  if (s && s.productCount > 0) return "stock";
  return null;
}

export interface WarehouseForm {
  code: string;
  name: string;
  address: string;
  phone: string;
}

export type FormErrKey = "required" | "phone";
export type FormErrors = Partial<Record<keyof WarehouseForm, FormErrKey>>;

const PHONE = /^[0-9 +()-]+$/;

// readForm trims the fields and upper-cases the code (the server stores it
// upper-case, so the form shows what will be saved).
export function readForm(get: (k: keyof WarehouseForm) => string): WarehouseForm {
  return {
    code: get("code").trim().toUpperCase(),
    name: get("name").trim(),
    address: get("address").trim(),
    phone: get("phone").trim(),
  };
}

// checkForm: name always required; the code only when adding (it cannot change
// later); the phone optional but phone-like.
export function checkForm(f: WarehouseForm, editing: boolean): FormErrors {
  const e: FormErrors = {};
  if (!editing && f.code === "") e.code = "required";
  if (f.name === "") e.name = "required";
  if (f.phone !== "" && !PHONE.test(f.phone)) e.phone = "phone";
  return e;
}
