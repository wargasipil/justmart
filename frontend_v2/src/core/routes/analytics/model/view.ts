import { type Column, isoDate } from '@wargasipil/san-ui-kit';
import type { Cell } from './csv';
import type { Range } from './period';

// The page's views and how they open: Daily (the chart first), Products and
// Users (the table first); the link that opens the page may name the view
// (?view=products). Which columns show and the CSV of the table on show.

export type View = 'daily' | 'products' | 'users';
export const views: readonly View[] = ['daily', 'products', 'users'];
export const viewOf = (p: string | null): View => (views.includes(p as View) ? (p as View) : (LEGACY[p ?? ''] ?? 'daily'));

// The old frontend's /analytics/<page> links (and its "product" / "user"
// names) open the view that asks the same question.
const LEGACY: Record<string, View> = { product: 'products', user: 'users' };

export type Mode = 'chart' | 'table';
export const defaultModes: Record<View, Mode> = { daily: 'chart', products: 'table', users: 'table' };

// AnaColumn is a table column with what it writes into the CSV (plain numbers).
export type AnaColumn<T, K extends string> = Column<T, K> & { csv(row: T): Cell };

// shownColumns leaves out the hidden columns; the first one (the row's name) always shows.
export function shownColumns<C extends { key: string }>(columns: readonly C[], hidden: readonly string[]): C[] {
  return columns.filter((c, i) => i === 0 || !hidden.includes(c.key));
}

// toggled hides a shown column or shows a hidden one.
export const toggled = (hidden: readonly string[], key: string) =>
  hidden.includes(key) ? hidden.filter((k) => k !== key) : [...hidden, key];

// csvTable is the header and the rows of the CSV: the columns on show, the rows in their order.
export function csvTable<T, K extends string>(columns: readonly AnaColumn<T, K>[], rows: readonly T[]) {
  return { header: columns.map((c) => c.header), rows: rows.map((r) => columns.map((c) => c.csv(r))) };
}

// fileParts names the CSV file: the page, the view and the period's days.
export const fileParts = (page: string, view: string, p: Range) => [page, view, isoDate(p.start), isoDate(p.end)];
