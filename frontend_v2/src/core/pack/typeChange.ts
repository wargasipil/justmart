import type { BusinessType } from "./types";

// The one-time notice after the shop's business type changed (config.yaml
// business.type + restart): the app's name was probably picked for the old
// type ("Apotek Sehat" on what is now a shop), so the owner is asked once
// whether to rename it. Remembered per browser: the last type this browser
// ran is kept in localStorage.
export const SEEN_TYPE_KEY = "justmart_business_type_seen";

export interface TypeChange {
  from: BusinessType;
  to: BusinessType;
}

const TYPES: readonly BusinessType[] = ["pharmacy", "retail", "restaurant"];

// typeChange reports the change to tell the owner about, given the type this
// browser saw last (null = never ran here: nothing to tell) and the current
// one. Whatever it returns, the caller stores `current` as seen.
export function typeChange(seen: string | null, current: BusinessType): TypeChange | undefined {
  if (!seen || !(TYPES as readonly string[]).includes(seen) || seen === current) return undefined;
  return { from: seen as BusinessType, to: current };
}
