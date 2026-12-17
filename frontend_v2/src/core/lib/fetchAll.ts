// fetchAll reads every row of a server-paginated List RPC for an export: one
// request per 1000 rows (the server's cap per page) until the total is
// reached, so an export is never silently cut at the first page. `max` stops
// a runaway export; `capped` says the file is shorter than the list.

export const EXPORT_PAGE = 1000;
export const EXPORT_MAX = 50_000;

export interface Page<T> {
  rows: readonly T[];
  total: number;
}

export interface AllRows<T> {
  rows: T[];
  total: number;
  capped: boolean;
}

export async function fetchAll<T>(page: (limit: number, offset: number) => Promise<Page<T>>, max = EXPORT_MAX): Promise<AllRows<T>> {
  const rows: T[] = [];
  let total = 0;
  for (let offset = 0; offset < max; offset += EXPORT_PAGE) {
    const res = await page(Math.min(EXPORT_PAGE, max - offset), offset);
    total = res.total;
    rows.push(...res.rows);
    // A short page is the last one, even if rows were added meanwhile.
    if (res.rows.length < EXPORT_PAGE || rows.length >= total) break;
  }
  return { rows: rows.slice(0, max), total, capped: total > max };
}
