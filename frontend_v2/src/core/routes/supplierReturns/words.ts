import type { TFunction } from "i18next";

import type { PurchaseReturn } from "@gen/purchasing_iface/v1/return_pb";

import { statusView, type Tone } from "./model";

// How the return screens word things (texts in texts.{id,en}.json under
// v2.supplierReturns.*). Numbers, money and days come from the stock pages.
export const K = "v2.supplierReturns.";
export const LIST = "/supplier-returns";
export { isoText, money, num, unixDate, dayMonth, useLang } from "../stock/format";

export function statusText(
  t: TFunction,
  r: Pick<PurchaseReturn, "status" | "overdue" | "daysSinceSent" | "lineCount" | "openLineCount">,
): { label: string; tone: Tone } {
  const v = statusView(r);
  return {
    label: t(`${K}status.${v.word}`, {
      done: v.done,
      all: v.all,
      days: v.days,
    }),
    tone: v.tone,
  };
}

export const reasonText = (t: TFunction, reason: number, raw = "") => (reason >= 1 && reason <= 4 ? t(`${K}reason.${reason}`) : raw || "—");
