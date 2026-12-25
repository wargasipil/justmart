// The payment side of the cashier: Tunai / Non-tunai / Tempo, the cash
// handed over, the Tempo form, and the cart discount + service fee mirrored
// from the draft (committed through the cart, so they queue behind any
// change in flight). Ported from the old usePosPayment.
import { todayOf, type Ymd } from "@wargasipil/san-ui-kit";
import { useEffect, useState } from "react";

import type { Sale } from "@gen/pos_iface/v1/sale_pb";

import { addDays, checkCreditCheckout, creditRequest, DEFAULT_DUE_DAYS } from "../credit/model";
import { changeDue, type DiscountType, discountFromWire, discountToWire, dueNow, type PayMode, paymentPart } from "./model/cart";
import type { PosCart } from "./usePosCart";

export type Mode = PayMode | "credit";

export function usePosPayment(sale: Sale | null, cart: Pick<PosCart, "setServiceFee" | "setCartDiscount">) {
  const [mode, setMode] = useState<Mode>("cash");
  // the Tempo down payment is paid cash or non-cash
  const [downMode, setDownMode] = useState<PayMode>("cash");
  const [paid, setPaid] = useState<number | null>(null);
  const [dueDate, setDueDate] = useState<Ymd | null>(() => addDays(todayOf(), DEFAULT_DUE_DAYS));
  const [downPayment, setDownPayment] = useState<number | null>(null);
  const [fee, setFee] = useState<number | null>(null);
  const [disc, setDisc] = useState<{ type: DiscountType; value: number | null }>({ type: "FIXED", value: null });

  // Keep the fee mirrored to the sale (attaching a prescription sets it).
  useEffect(() => {
    const v = Number(sale?.biayaJasa ?? 0n);
    setFee(v || null);
  }, [sale?.biayaJasa]);
  useEffect(() => {
    const type = (sale?.cartDiscountType || "FIXED") as DiscountType;
    const v = discountFromWire(type, Number(sale?.cartDiscountValue ?? 0n));
    setDisc({ type, value: v || null });
  }, [sale?.id, sale?.cartDiscountType, sale?.cartDiscountValue]);

  const commitFee = async (v: number | null) => {
    if (!sale) return;
    const n = Math.max(0, v ?? 0);
    if (n === Number(sale.biayaJasa)) return;
    await cart.setServiceFee(BigInt(n));
  };
  const commitDiscount = async (type: DiscountType, value: number | null) => {
    if (!sale) return;
    const human = Math.max(0, value ?? 0);
    if (type === ((sale.cartDiscountType || "FIXED") as DiscountType) && discountToWire(type, human) === Number(sale.cartDiscountValue)) return;
    await cart.setCartDiscount(type, human);
  };

  const credit = mode === "credit";
  const pay: PayMode = credit ? downMode : mode;
  const total = Number(sale?.total ?? 0n);
  const hasItems = (sale?.items.length ?? 0) > 0;
  const creditForm = { customerId: sale?.customerId ?? "", dueDate, downPayment, total, hasItems, cash: pay === "cash", paid };
  const creditErrors = credit ? checkCreditCheckout(creditForm, todayOf()) : {};
  const f = { sale, pay, paid, credit, downPayment: downPayment ?? 0 };

  return {
    mode,
    setMode,
    downMode,
    setDownMode,
    paid,
    setPaid,
    dueDate,
    setDueDate,
    downPayment,
    setDownPayment,
    fee,
    setFee,
    commitFee,
    disc,
    setDisc,
    commitDiscount,
    credit,
    pay,
    total,
    dueNow: dueNow(f),
    change: changeDue(f),
    creditErrors,
    creditOk: Object.keys(creditErrors).filter((k) => k !== "paid").length === 0,
    // creditZero: Tempo on a cart of Rp 0, which cannot be owed.
    creditZero: !!creditErrors.total,
    // payInFull: from a down payment of the whole total, back to paying the
    // sale in full the way the down payment was being paid (the cash typed
    // under it stays).
    payInFull: () => {
      setMode(downMode);
      setDownPayment(null);
    },
    // request: CompleteSale's payment part.
    request: () => ({
      // a Tempo sale with no down payment takes no money now
      ...paymentPart({ sale, pay, paid, credit, downPayment }),
      credit: credit ? creditRequest(creditForm) : undefined,
    }),
    // reset: back to the defaults for the next customer.
    reset: () => {
      setMode("cash");
      setDownMode("cash");
      setPaid(null);
      setDueDate(addDays(todayOf(), DEFAULT_DUE_DAYS));
      setDownPayment(null);
    },
  };
}

export type PosPayment = ReturnType<typeof usePosPayment>;
