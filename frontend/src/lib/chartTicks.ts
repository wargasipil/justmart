// How many ticks a chart's value axis gets.
//
// Recharts asks for five ticks by default. With decimals off (a count, units, Rupiah) it then stretches a small axis
// to fit five WHOLE steps: one refund drew an axis of 0–4, so its bar or line reached a quarter of the chart's height.
// For whole-number figures the axis gets one tick per whole step instead, up to the default five: a maximum of 2 reads
// 0, 1, 2 and fills the chart; a larger span keeps Recharts' five nice ticks.

type Row = Record<string, string | number>;

/** Recharts' own default number of value-axis ticks. */
export const DEFAULT_TICK_COUNT = 5;

/**
 * The value axis's tick count for whole-number figures: the whole steps between the axis's ends (0 is always on the
 * axis, as Recharts draws it, and a negative figure such as a refund day's takes the axis below it), plus one, at least
 * 2 and at most DEFAULT_TICK_COUNT.
 */
export function wholeTickCount(data: Row[], keys: string[]): number {
  let lo = 0;
  let hi = 0;
  for (const row of data) {
    for (const key of keys) {
      const v = Number(row[key]);
      if (!Number.isFinite(v)) continue;
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
  }
  const steps = Math.ceil(hi) - Math.floor(lo);
  return Math.max(2, Math.min(DEFAULT_TICK_COUNT, steps + 1));
}

/** The tick count for an axis: Recharts' default when decimals are allowed, else fitted to the whole figures. */
export function valueTickCount(data: Row[], keys: string[], allowDecimals: boolean): number {
  return allowDecimals ? DEFAULT_TICK_COUNT : wholeTickCount(data, keys);
}
