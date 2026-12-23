// useKasir is the Kasir resto's state and actions (card R5): the server's
// DRAFT order (core's usePosCart), the order header (type, name, queue number
// through SetOrderInfo), the menu grid's facts, the single-method payment,
// Bagi bayar, and the counter flow (Bayar dulu: pay and send the ticket;
// Bayar nanti: send first, pay from Belum bayar).
import { useBreakpointValue } from "@chakra-ui/react";
import { todayOf } from "@wargasipil/san-ui-kit";
import { notify } from "../../../core/lib/notify";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Product } from "@gen/inventory_iface/v1/product_pb";
import { PaymentSource, type Sale } from "@gen/pos_iface/v1/sale_pb";
import { CounterFlow } from "@gen/settings_iface/v1/settings_pb";

import { saleClient } from "../../../core/lib/clients";
import { usePack } from "../../../core/pack/active";
import { isoOf } from "../../../core/routes/credit/model";
import { baseUnitOf, sumStockByProduct } from "../../../core/routes/pos/model/cart";
import { useCatalogLookup } from "../../../core/routes/pos/useCatalogLookup";
import { tenderRequest, type TenderDraft } from "../../../core/routes/pos/model/tenders";
import { queueLabel } from "../../../core/routes/pos/parts/OpenOrders";
import { useCatalog, useCheckoutSettings, useOpenOrders, useStockLevels } from "../../../core/routes/pos/queries";
import { usePosCart } from "../../../core/routes/pos/usePosCart";
import { usePosOptions } from "../../../core/routes/pos/usePosOptions";
import { ALL, changeOf, filterMenu, inBill, itemCount, kindOf, type Method, menuChips, nextKind, type OrderKind, orderTypeOf, payProblem, sellable, tenderOf, tileState, type TileState } from "./model";
import { useMenuCategories, usePortions } from "./queries";
import { useChannels } from "../channels/queries";

export const KR = "pack.restaurant.kasir.";

export type PhoneStep = "menu" | "order" | "pay" | "waiting";

// KasirOptions: the Kasir on a table's bill (Meja, card R7): the order is
// that bill (opened by the page, never a fresh cart), its button is always
// "Kirim ke dapur" (a table pays at the Meja screen), and after sending the
// page goes back to the table (onSent). No queue number, no Belum bayar.
export interface KasirOptions {
  table?: boolean;
  onSent?: (s: Sale) => void;
}

export function useKasir(opts: KasirOptions = {}) {
  const table = !!opts.table;
  const { t } = useTranslation();
  const { features } = usePack();
  const phone = useBreakpointValue({ base: true, md: false }, { ssr: false }) ?? false;
  const cart = usePosCart();
  const { sale } = cart;

  // ----- the menu -----
  const catalogQ = useCatalog();
  const stockQ = useStockLevels();
  const portionsQ = usePortions();
  const categoriesQ = useMenuCategories();
  const catalog = useMemo(() => catalogQ.data ?? [], [catalogQ.data]);
  const [query, setQuery] = useState("");
  // The loaded menu plus what the server found beyond it (more than
  // CATALOG_LIMIT menu items: the same lookup as core's cashier).
  const lookup = useCatalogLookup(catalog, query);
  const products = lookup.products;
  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const categories = useMemo(() => categoriesQ.data ?? [], [categoriesQ.data]);
  const known = useMemo(() => new Set(categories.map((c) => c.id)), [categories]);
  const stock = useMemo(() => sumStockByProduct(stockQ.data ?? [], features.expiredLotsUnsellable, isoOf(todayOf())), [stockQ.data, features.expiredLotsUnsellable]);
  const [chip, setChip] = useState(ALL);
  const chips = useMemo(() => menuChips(products, categories, t(`${KR}all`), t(`${KR}other`)), [products, categories, t]);
  const shown = useMemo(() => filterMenu(products, chip, query, known), [products, chip, query, known]);
  // The minute the tiles were last read (Ketersediaan moves with the clock).
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const h = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(h);
  }, []);
  const stateFor = useCallback(
    (p: Product): TileState =>
      tileState(p, { portions: portionsQ.data?.get(p.id), stock: p.hasRecipe ? undefined : Number(stock.get(p.id)?.sellable ?? 0n), now }),
    [portionsQ.data, stock, now],
  );
  const stateOf = useCallback(
    (id: string): TileState => {
      const p = productById.get(id);
      if (!p) return { kind: "ok" };
      return stateFor(p);
    },
    [productById, stateFor],
  );
  const counts = useMemo(() => inBill(sale), [sale]);
  // The category's place in the chip row picks its tile colour.
  const colourOf = useMemo(() => {
    const m = new Map<string, number>();
    chips.forEach((c, i) => m.set(c.value, i));
    return (categoryId: string) => (m.get(categoryId && known.has(categoryId) ? categoryId : "other") ?? 0);
  }, [chips, known]);

  // ----- the counter flow -----
  const checkoutQ = useCheckoutSettings(true);
  const payLater = !table && checkoutQ.data?.counterFlow === CounterFlow.PAY_LATER;
  const openQ = useOpenOrders(payLater);
  const sent = (sale?.sentAt ?? 0n) > 0n;
  // Bayar nanti: a new order goes to the kitchen unpaid; one opened from
  // Belum bayar is paid here.
  const sendsFirst = table || (payLater && !sent);
  const unfired = (sale?.items ?? []).some((i) => i.qty > i.firedQty);

  // ----- the order header -----
  const kind: OrderKind = kindOf(sale?.orderType);
  const [name, setName] = useState("");
  useEffect(() => setName(sale?.orderName ?? ""), [sale?.id, sale?.orderName]);
  const setInfo = useCallback(
    (k: OrderKind | null, n: string) =>
      cart.change(async (s) => saleClient.setOrderInfo({ saleId: s.id, orderType: k ? orderTypeOf(k) : undefined, orderName: n.trim() }), true),
    [cart],
  );
  // The order gets its queue number with its first dish.
  const numbering = useRef("");
  useEffect(() => {
    if (!sale || table || sale.tableId || sale.queueNo > 0 || sale.items.length === 0 || numbering.current === sale.id) return;
    numbering.current = sale.id;
    void setInfo(null, sale.orderName);
  }, [sale, setInfo]);
  // Saluran penjualan (card R9): an Ojol order picks its channel (GoFood
  // ...), which prices the bill for it; the platform pays it. One channel
  // only = picked with Ojol.
  const channelsQ = useChannels(true, !table);
  const channels = useMemo(() => channelsQ.data ?? [], [channelsQ.data]);
  const channelId = sale?.channelId ?? "";
  const channel = channels.find((c) => c.id === channelId);
  const channelName = channel?.name ?? sale?.channelName ?? "";
  const setChannel = useCallback(
    (id: string) => cart.change(async (s) => saleClient.setOrderInfo({ saleId: s.id, orderName: name.trim(), channelId: id }), true),
    [cart, name],
  );
  const [channelRef, setChannelRef] = useState("");
  useEffect(() => setChannelRef(sale?.channelRef ?? ""), [sale?.id, sale?.channelRef]);
  const commitRef = () => {
    if (!sale || channelRef.trim() === (sale.channelRef ?? "")) return;
    void cart.change(async (s) => saleClient.setOrderInfo({ saleId: s.id, orderName: name.trim(), channelRef: channelRef.trim() }), true);
  };
  const pickKind = (k: OrderKind) => {
    if (k === kind && sale?.orderType) return;
    if (k === "ojol" && channels.length === 1 && !channelId) {
      void setChannel(channels[0]!.id);
      return;
    }
    void setInfo(k, name);
  };
  const commitName = () => {
    if (name.trim() === (sale?.orderName ?? "")) return;
    void setInfo(null, name);
  };

  // ----- adding -----
  const searchRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const options = usePosOptions(cart, productById, () => {
    // A search found the dish: back to the whole grid.
    setQuery("");
    if (!phone) requestAnimationFrame(() => searchRef.current?.focus());
  });
  const add = async (productId: string, found?: Product) => {
    const p = found ?? productById.get(productId);
    if (!p) return;
    const st = stateFor(p);
    if (!sellable(st)) {
      notify(t(st.kind === "notNow" ? `${KR}notNow` : `${KR}soldOutTap`, { name: p.name }), "warning");
      return;
    }
    const unitId = baseUnitOf(p)?.id ?? "";
    if (options.wants(p)) {
      options.open(p, unitId);
      return;
    }
    if (await cart.addLine({ productId, productUnitId: unitId, qty: 1 })) setQuery("");
  };
  const onEnter = async () => {
    const scanned = await lookup.scan(query);
    const first = scanned ?? (shown.length === 1 ? shown[0] : undefined);
    if (!first) return;
    void add(first.id, first);
    setQuery("");
  };

  // ----- paying -----
  const [method, setMethod] = useState<Method>("cash");
  const [received, setReceived] = useState<number | null>(null);
  const total = Number(sale?.total ?? 0n);
  const items = itemCount(sale);
  // An order with a channel is paid by the platform: nothing to hand over.
  const viaChannel = channelId !== "";
  const problem = viaChannel ? (items === 0 ? "empty" : null) : payProblem(total, items, method, received);
  const change = viaChannel ? null : changeOf(total, method, received);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Sale | null>(null);
  const [splitOpen, setSplitOpen] = useState(false);
  const [step, setStep] = useState<PhoneStep>("menu");
  const resetPay = () => {
    setMethod("cash");
    setReceived(null);
  };
  const finished = (s: Sale | null) => {
    if (!s) return;
    setDone(s);
    resetPay();
    setQuery("");
    setStep("menu");
  };

  const send = async () => {
    if (!sale || items === 0 || busy) return;
    setBusy(true);
    try {
      const s = await cart.send(name);
      if (!s) return;
      resetPay();
      setStep("menu");
      if (opts.onSent) {
        opts.onSent(s);
        return;
      }
      notify(t(`${KR}sent`, { no: queueLabel(s.queueNo) }), "success");
      await cart.ensureSale();
    } finally {
      setBusy(false);
    }
  };
  const pay = async () => {
    if (problem) {
      if (problem === "short") notify(t(`${KR}shortPaid`), "warning");
      return;
    }
    if (busy) return;
    setBusy(true);
    try {
      if (name.trim() !== (sale?.orderName ?? "")) await setInfo(null, name);
      if (viaChannel) finished(await cart.complete(PaymentSource.NON_CASH, BigInt(total)));
      else finished(await cart.complete(PaymentSource.UNSPECIFIED, 0n, undefined, [tenderOf(total, method, received)]));
    } finally {
      setBusy(false);
    }
  };
  // finish: the main button and F8.
  const finish = () => void (sendsFirst ? send() : pay());
  const paySplit = async (parts: TenderDraft[]) => {
    setBusy(true);
    try {
      const s = await cart.complete(PaymentSource.UNSPECIFIED, 0n, undefined, tenderRequest(parts));
      if (!s) return;
      setSplitOpen(false);
      finished(s);
    } finally {
      setBusy(false);
    }
  };
  const openOrder = async (o: Sale) => {
    if (!(await cart.open(o.id))) {
      notify(t("v2.pos.open.busy"), "warning");
      return;
    }
    resetPay();
    setStep(phone ? "order" : "menu");
  };
  const next = async () => {
    setDone(null);
    await cart.ensureSale();
    if (!phone) requestAnimationFrame(() => searchRef.current?.focus());
  };

  return {
    phone,
    cart,
    sale,
    // menu
    products,
    productById,
    loading: catalogQ.isPending,
    chips,
    chip,
    setChip,
    query,
    setQuery,
    shown,
    stateOf,
    counts,
    colourOf,
    add,
    onEnter,
    searchRef,
    options,
    // header
    kind,
    pickKind,
    cycleKind: () => pickKind(nextKind(kind)),
    channels,
    channelId,
    channelName,
    channelAccount: channel?.accountName ?? "",
    setChannel: (id: string) => void setChannel(id),
    channelRef,
    setChannelRef,
    commitRef,
    viaChannel,
    name,
    setName,
    commitName,
    nameRef,
    // flow
    payLater,
    sendsFirst,
    sent,
    unfired,
    openOrders: openQ.data?.rows ?? [],
    openOrder,
    send,
    // pay
    method,
    setMethod,
    received,
    setReceived,
    total,
    items,
    problem,
    change,
    busy: busy || cart.completing,
    finish,
    split: features.splitPayment && !viaChannel ? () => setSplitOpen(true) : undefined,
    splitDialog: { open: splitOpen, paying: busy, onClose: () => setSplitOpen(false), onPay: (parts: TenderDraft[]) => void paySplit(parts) },
    done,
    next,
    step,
    setStep,
  };
}

export type Kasir = ReturnType<typeof useKasir>;
