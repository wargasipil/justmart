// The cashier's cart: the server-side DRAFT sale and every change to it.
// Ported from the old frontend's usePosCart with its three guarantees:
//  1. SERIAL. Every request on the draft runs through one promise chain: a
//     change starts only after the previous reply was applied, so two quick
//     clicks cannot race and show a cart the server does not hold.
//  2. ONE DRAFT. ensureSale shares an in-flight StartSale.
//  3. RECOVER. A draft that vanished (the 24h sweeper, finished or cancelled
//     elsewhere) answers sale.not_found / sale.not_draft: it is dropped and a
//     fresh one started; an ADD is retried once so the scanned item lands. A
//     FINISH answering sale.not_draft first reads the sale back: if it did
//     complete (lost reply) that is shown as a normal finish, so a sale is
//     never rung twice.
import { useQueryClient } from "@tanstack/react-query";
import { notify } from "@wargasipil/san-ui-kit";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { type PaymentSource, type Sale, type SaleItem, SaleStatus } from "@gen/pos_iface/v1/sale_pb";

import { saleClient } from "../../lib/clients";
import { errorCode } from "../../lib/errors";
import { serverFieldError, tokenOf } from "../../lib/formErrors";
import { type DeferredAdd, keepOpenCart, keptCartFits } from "../../lib/posStorage";
import { type DiscountType, discountToWire } from "./model/cart";

const NOT_FOUND = "sale.not_found";
const NOT_DRAFT = "sale.not_draft";

type Reply = { sale?: Sale };
type RunOpts = {
  // ensure: start a draft first when there is none (add, attach).
  ensure?: boolean;
  // retry: after recovering a dead draft, retry once on the fresh one (add).
  retry?: boolean;
  // gate: checked against the live draft before each attempt; false skips.
  gate?: (sale: Sale) => boolean;
};
export type AddLine = {
  productId: string;
  productUnitId: string;
  qty: number;
  // Menu options (card R6): the picks and kitchen note from the options
  // dialog; optionsChosen = the picks are the guest's (no defaults filled).
  optionIds?: string[];
  note?: string;
  optionsChosen?: boolean;
};
export type CreditPart = { isCredit: true; dueDate: string; downPayment: bigint };
// TenderPart: a split bill's parts (Bagi bayar, restaurant).
export type TenderPart = { method: number; amount: bigint; received: bigint }[];

// sent: an open order ("Bayar nanti") already in the kitchen and owed. The
// till never discards one (the server refuses: sale.order_sent).
// A draft that lives somewhere else is kept the same way: a table's bill
// (Meja, restaurant card R7) is freed by paying it, never by leaving the
// order screen (the server refuses: sale.on_table).
const sent = (s: Sale | null) => !!s && (s.sentAt > 0n || s.tableId !== "");

// picksOf: a line's options and note to add it again (a unit change, a
// copied cart). Only a line that has some sends them, so a shop without
// options never sends any.
const picksOf = (it: SaleItem): Pick<AddLine, "optionIds" | "note" | "optionsChosen"> => {
  const optionIds = it.options.map((o) => o.optionId).filter(Boolean);
  return optionIds.length > 0 || it.note ? { optionIds, note: it.note, optionsChosen: true } : {};
};

export function usePosCart() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [sale, setSale] = useState<Sale | null>(null);
  const [completing, setCompleting] = useState(false);
  // The open shift of this till's drawer (Buka kasir, card R4): every sale
  // completed here is stamped with it ("" = none).
  const shiftRef = useRef("");
  const setShift = useCallback((id: string) => {
    shiftRef.current = id;
  }, []);
  // saleRef is the live draft: queued changes and the unmount cleanup read it.
  const saleRef = useRef<Sale | null>(null);
  const tailRef = useRef<Promise<unknown>>(Promise.resolve());
  const startingRef = useRef<Promise<Sale | null> | null>(null);
  const aliveRef = useRef(true);
  // keepDraftRef: set before going to Resep baru so leaving keeps the draft.
  const keepDraftRef = useRef(false);

  const apply = useCallback((next: Sale | null) => {
    saleRef.current = next;
    setSale(next);
    // The open cart's id stays in this browser (lib/posStorage), so a reload
    // or the old screens at /lama take the same cart back. A sent order or a
    // table's bill is not the till's cart: those reopen from their lists.
    keepOpenCart(next && next.status === SaleStatus.DRAFT && !sent(next) ? next.id : null);
  }, []);

  const fail = useCallback((err: unknown) => notify.failed({ title: t("v2.pos.failed"), description: serverFieldError(err).message, code: errorCode(err), error: err }), [t]);

  const enqueue = useCallback(<T,>(task: () => Promise<T>): Promise<T> => {
    const next = tailRef.current.then(task);
    tailRef.current = next.catch(() => undefined);
    return next;
  }, []);

  const ensureSale = useCallback((): Promise<Sale | null> => {
    if (saleRef.current) return Promise.resolve(saleRef.current);
    if (!startingRef.current) {
      startingRef.current = saleClient
        .startSale({})
        .then((res) => {
          const s = res.sale ?? null;
          if (s && !aliveRef.current) {
            // The cashier was left while StartSale was in flight.
            void saleClient.discardSale({ saleId: s.id }).catch(() => {});
            return null;
          }
          if (s) apply(s);
          return s;
        })
        .catch((err) => {
          fail(err);
          return null;
        })
        .finally(() => {
          startingRef.current = null;
        });
    }
    return startingRef.current;
  }, [apply, fail]);

  const recover = useCallback(async (): Promise<Sale | null> => {
    const hadItems = (saleRef.current?.items.length ?? 0) > 0;
    apply(null);
    if (hadItems) notify(t("v2.pos.cartExpired"), "info");
    return ensureSale();
  }, [apply, ensureSale, t]);

  const run = useCallback(
    (op: (s: Sale) => Promise<Reply>, opts: RunOpts = {}): Promise<boolean> =>
      enqueue(async () => {
        if (!aliveRef.current) return false;
        let s = opts.ensure ? await ensureSale() : saleRef.current;
        for (let attempt = 0; s; attempt++) {
          if (opts.gate && !opts.gate(s)) return false;
          try {
            const res = await op(s);
            if (res.sale) apply(res.sale);
            return true;
          } catch (err) {
            const token = tokenOf(err);
            if (token !== NOT_FOUND && token !== NOT_DRAFT) {
              fail(err);
              return false;
            }
            const fresh = await recover();
            s = opts.retry && attempt === 0 ? fresh : null;
          }
        }
        return false;
      }),
    [enqueue, ensureSale, apply, recover, fail],
  );

  const addLine = useCallback(
    (line: AddLine, gate?: (s: Sale) => boolean) => run((s) => saleClient.addItem({ saleId: s.id, ...line }), { ensure: true, retry: true, gate }),
    [run],
  );
  const removeLine = useCallback((itemId: string) => run((s) => saleClient.removeItem({ saleId: s.id, itemId })), [run]);
  const changeQty = useCallback(
    (itemId: string, qty: number) => (qty <= 0 ? removeLine(itemId) : run((s) => saleClient.setItemQuantity({ saleId: s.id, itemId, qty }))),
    [run, removeLine],
  );
  // changeUnit: remove + re-add at the new unit with the same number (and the
  // same options and note), as one queued change.
  const changeUnit = useCallback(
    (item: SaleItem, unitId: string) => {
      if (unitId === item.productUnitId) return Promise.resolve(false);
      return run(async (s) => {
        const removed = await saleClient.removeItem({ saleId: s.id, itemId: item.id });
        try {
          return await saleClient.addItem({ saleId: s.id, productId: item.productId, productUnitId: unitId, qty: item.qty, ...picksOf(item) });
        } catch (err) {
          if (removed.sale) apply(removed.sale);
          throw err;
        }
      });
    },
    [run, apply],
  );
  // setItemOptions: a line's options and kitchen note, then its qty when the
  // dialog changed it ("Ubah", card R6), as one queued change.
  const setItemOptions = useCallback(
    (item: SaleItem, optionIds: string[], note: string, qty: number) =>
      run(async (s): Promise<Reply> => {
        const res = await saleClient.setItemOptions({ saleId: s.id, itemId: item.id, optionIds, note });
        if (qty > 0 && qty !== item.qty) {
          if (res.sale) apply(res.sale);
          return saleClient.setItemQuantity({ saleId: s.id, itemId: item.id, qty });
        }
        return res;
      }),
    [run, apply],
  );
  const setCustomer = useCallback((customerId: string) => run((s) => saleClient.setSaleCustomer({ saleId: s.id, customerId })), [run]);
  const attachPrescription = useCallback(
    (prescriptionId: string) => run((s) => saleClient.attachPrescription({ saleId: s.id, prescriptionId }), { ensure: true }),
    [run],
  );
  const detachPrescription = useCallback(() => run((s) => saleClient.detachPrescription({ saleId: s.id })), [run]);
  const setServiceFee = useCallback((biayaJasa: bigint) => run((s) => saleClient.setServiceFee({ saleId: s.id, biayaJasa })), [run]);
  const setCartDiscount = useCallback(
    (type: DiscountType, human: number) =>
      run((s) => saleClient.setCartDiscount({ saleId: s.id, discountType: type, discountValue: BigInt(Math.max(0, discountToWire(type, human))) })),
    [run],
  );
  const setLineDiscount = useCallback(
    (itemId: string, type: DiscountType, human: number) =>
      run((s) => saleClient.setLineDiscount({ saleId: s.id, itemId, discountType: type, discountValue: BigInt(Math.max(0, discountToWire(type, human))) })),
    [run],
  );
  const clearLineDiscount = useCallback((itemId: string) => run((s) => saleClient.clearLineDiscount({ saleId: s.id, itemId })), [run]);

  const afterSale = useCallback(() => {
    for (const key of [["orders"], ["stock"], ["products"], ["money"], ["customers"], ["credit"], ["reports"], ["pos", "today"], ["pos", "stock"], ["pos", "open"], ["bell"], ["shifts"]]) {
      void qc.invalidateQueries({ queryKey: key });
    }
  }, [qc]);

  // complete resolves to the finished sale, or null when nothing finished.
  const complete = useCallback(
    (paymentSource: PaymentSource, paidAmount: bigint, credit?: CreditPart, tenders?: TenderPart): Promise<Sale | null> =>
      enqueue(async () => {
        const s = saleRef.current;
        if (!s || !aliveRef.current) return null;
        setCompleting(true);
        try {
          const res = await saleClient.completeSale({ saleId: s.id, paymentSource, paidAmount, ...(credit ?? {}), ...(tenders ? { tenders } : {}), shiftId: shiftRef.current });
          apply(null);
          afterSale();
          return res.sale ?? null;
        } catch (err) {
          const token = tokenOf(err);
          if (token === NOT_DRAFT) {
            const got = await saleClient.getSale({ id: s.id }).catch(() => null);
            if (got?.sale?.status === SaleStatus.COMPLETED) {
              apply(null);
              afterSale();
              return got.sale;
            }
          }
          if (token === NOT_FOUND || token === NOT_DRAFT) await recover();
          else fail(err);
          return null;
        } finally {
          setCompleting(false);
        }
      }),
    [enqueue, apply, afterSale, recover, fail],
  );

  // discard drops the DRAFT (a warehouse switch: stock is per warehouse, so
  // the cart cannot follow). The next add starts a fresh one.
  const discard = useCallback(
    () =>
      enqueue(async () => {
        if (startingRef.current) await startingRef.current;
        const s = saleRef.current;
        if (!s) return;
        if (!sent(s)) await saleClient.discardSale({ saleId: s.id }).catch(() => {});
        apply(null);
      }),
    [enqueue, apply],
  );

  // send: "Kirim ke dapur" (Bayar nanti). The order goes to the kitchen
  // unpaid with its name and waits in Belum bayar; the till moves on to a
  // fresh cart. Resolves to the sent order (its queue number), or null.
  const send = useCallback(
    (orderName: string): Promise<Sale | null> =>
      enqueue(async () => {
        const s = saleRef.current;
        if (!s || !aliveRef.current) return null;
        try {
          const res = await saleClient.sendSale({ saleId: s.id, orderName });
          apply(null);
          void qc.invalidateQueries({ queryKey: ["pos", "open"] });
          return res.sale ?? null;
        } catch (err) {
          const token = tokenOf(err);
          if (token === NOT_FOUND || token === NOT_DRAFT) await recover();
          else fail(err);
          return null;
        }
      }),
    [enqueue, apply, recover, fail, qc],
  );

  // open: take an open order from Belum bayar into the till (to add dishes or
  // to pay). An empty unsent cart in the till is dropped; one with lines is
  // kept by refusing (false), so nothing typed is lost.
  const open = useCallback(
    (saleId: string): Promise<boolean> =>
      enqueue(async () => {
        const cur = saleRef.current;
        if (cur?.id === saleId) return true;
        if (cur && !sent(cur) && cur.items.length > 0) return false;
        const got = await saleClient.getSale({ id: saleId }).catch((err) => {
          fail(err);
          return null;
        });
        if (!got?.sale || got.sale.status !== SaleStatus.DRAFT) {
          void qc.invalidateQueries({ queryKey: ["pos", "open"] });
          return false;
        }
        if (cur && !sent(cur)) void saleClient.discardSale({ saleId: cur.id }).catch(() => {});
        apply(got.sale);
        return true;
      }),
    [enqueue, apply, fail, qc],
  );

  // putBack: leave an open order in Belum bayar and go back to a new cart.
  const putBack = useCallback(
    () =>
      enqueue(async () => {
        if (sent(saleRef.current)) apply(null);
      }),
    [enqueue, apply],
  );

  // restore: on arrival, take back the draft kept across Resep baru, else
  // start fresh; with a just-created prescription attach it and add the
  // product that waited for it. True when an attach was tried.
  const restore = useCallback(
    async (keptSaleId: string, attachRxId: string, deferred: DeferredAdd | null, me = { userId: "", warehouseId: "" }) => {
      await enqueue(async () => {
        if (keptSaleId) {
          const res = await saleClient.getSale({ id: keptSaleId }).catch(() => null);
          if (res?.sale && res.sale.status === SaleStatus.DRAFT && !sent(res.sale) && keptCartFits(res.sale, me)) {
            apply(res.sale);
            return;
          }
        }
        await ensureSale();
      });
      if (!attachRxId) return false;
      await run(
        async (s) => {
          let cur = (await saleClient.attachPrescription({ saleId: s.id, prescriptionId: attachRxId })).sale ?? s;
          if (deferred?.productId) {
            try {
              cur = (await saleClient.addItem({ saleId: cur.id, productId: deferred.productId, productUnitId: deferred.unitId, qty: 1 })).sale ?? cur;
            } catch (err) {
              apply(cur); // the prescription did attach
              throw err;
            }
          }
          return { sale: cur };
        },
        { ensure: true },
      );
      return true;
    },
    [enqueue, apply, ensureSale, run],
  );

  // copyFrom: a new cart with another sale's lines ("Duplikat ke kasir").
  const copyFrom = useCallback(
    async (saleId: string) => {
      const src = (await saleClient.getSale({ id: saleId }).catch(() => null))?.sale;
      if (!src) return;
      for (const it of src.items) await addLine({ productId: it.productId, productUnitId: it.productUnitId, qty: it.qty, ...picksOf(it) });
      if (src.customerId) await setCustomer(src.customerId);
    },
    [addLine, setCustomer],
  );

  // Leaving the cashier deletes an abandoned DRAFT (never finished, so no
  // trace in the order history). Best-effort.
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      if (keepDraftRef.current) return;
      const s = saleRef.current;
      if (s && s.status === SaleStatus.DRAFT && !sent(s)) {
        void saleClient.discardSale({ saleId: s.id }).catch(() => {});
        keepOpenCart(null);
      }
    };
  }, []);

  return {
    sale,
    currentSale: useCallback(() => saleRef.current, []),
    // change: any other request on the draft, queued like the rest (a pack's
    // own till asks its own RPCs through it, e.g. the Kasir resto's order
    // header, card R5). ensure = start a draft first when there is none.
    change: useCallback((op: (s: Sale) => Promise<Reply>, ensure = false) => run(op, { ensure }), [run]),
    setShift,
    ensureSale,
    addLine,
    changeQty,
    changeUnit,
    setItemOptions,
    removeLine,
    setCustomer,
    attachPrescription,
    detachPrescription,
    setServiceFee,
    setCartDiscount,
    setLineDiscount,
    clearLineDiscount,
    complete,
    completing,
    discard,
    send,
    open,
    putBack,
    restore,
    copyFrom,
    keepDraftOnLeave: useCallback(() => {
      keepDraftRef.current = true;
    }, []),
  };
}

export type PosCart = ReturnType<typeof usePosCart>;
