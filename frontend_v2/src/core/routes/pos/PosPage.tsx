import { Box, Grid, useBreakpointValue } from "@chakra-ui/react";
import { confirm, todayOf } from "@wargasipil/san-ui-kit";
import { notify } from "../../lib/notify";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router";

import { Role } from "@gen/auth_iface/v1/policy_pb";
import type { Product } from "@gen/inventory_iface/v1/product_pb";
import type { Sale } from "@gen/pos_iface/v1/sale_pb";

import { useAuth } from "../../lib/auth";
import { decodePrinter, savedPrinter, savePrinter } from "../../lib/printer";
import { loadShowOutOfStock, saveResepRoundTrip, saveShowOutOfStock, takeResepRoundTrip } from "../../lib/posStorage";
import { setActiveWarehouse, useActiveWarehouse } from "../../lib/warehouse";
import { usePack } from "../../pack/active";
import { useBusinessMode } from "../../queries/settings";
import { isoOf } from "../credit/model";
import { useOrderActions } from "../orders/useOrderActions";
import { useTillShiftControls } from "../shifts/parts/TillShift";
import { useMyWarehouses } from "../stock/queries";
import { useLang } from "../suppliers/format";
import { baseUnitOf, finishProblem, hiddenOutOfStock, rxMissingLines, searchRows, sumStockByProduct, type UnitRow } from "./model/cart";
import { CashierBar, KeyHints, PrinterMenu, WarehouseGate, WarehouseMenu } from "./parts/Bar";
import { CartPanel, PhoneCart } from "./parts/CartPanel";
import { CustomerDialog, DoneDialog, RxDialog } from "./parts/Dialogs";
import { SplitDialog } from "./parts/SplitDialog";
import { PhoneSearch, ProductSearch } from "./parts/Search";
import { useCatalog, useConnectors, useRxOf, useSaleCustomer, useStockLevels, useToday } from "./queries";
import { useCatalogLookup } from "./useCatalogLookup";
import { usePosCart } from "./usePosCart";
import { usePosOrders } from "./usePosOrders";
import { usePosOptions } from "./usePosOptions";
import { usePosPayment } from "./usePosPayment";
import { K, money } from "./words";

// releaseBodyLock undoes what an open Chakra dialog leaves on the page when
// the route changes under it (pointer-events / overflow on <body>,
// aria-hidden on the app root), so the next page is clickable.
function releaseBodyLock() {
  document.body.style.removeProperty("pointer-events");
  document.body.style.removeProperty("overflow");
  document.getElementById("root")?.removeAttribute("aria-hidden");
}

type Waiting = { productId: string; unitId: string; name: string };

// PosPage is the cashier (/pos), a full-screen work mode with no sidebar,
// made for the keyboard and the barcode scanner. It keeps the old cashier's
// behaviour: the cart is the server's DRAFT sale (one change at a time,
// recovered when it vanishes), the warehouse gate, the scan-by-SKU Enter,
// the prescription gate (pharmacy: a prescription-only medicine waits for a
// prescription, with the round trip to Resep baru keeping the cart), the
// receipt printer per till, Tunai / Non-tunai / Tempo, and F2 / F4 / F5 /
// F8 / Esc. Arriving with ?attachRx= attaches a prescription ("Tebus"),
// with ?copy= starts a cart from another sale ("Duplikat ke kasir").
export default function PosPage() {
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const { user } = useAuth();
  const { features } = usePack();
  const rx = features.prescriptions;
  const { requirePrescription } = useBusinessMode(!!user);
  // The prescription gate: pharmacy mode with "Wajib scan resep" on (the
  // server applies the same rule at AddItem / CompleteSale).
  const rxGate = rx && requirePrescription;
  const phone = useBreakpointValue({ base: true, md: false }, { ssr: false }) ?? false;

  // ----- warehouse gate -----
  const warehousesQ = useMyWarehouses();
  const warehouses = useMemo(() => warehousesQ.data ?? [], [warehousesQ.data]);
  // The session's warehouse (lib/warehouse): the top bar's switch and this
  // till's menu change the same one.
  const warehouse = useActiveWarehouse();
  // The session starts in the user's default warehouse (SessionWarehouse), so
  // the gate only asks a user with several warehouses and no default.
  const gateOpen =
    !!warehousesQ.data && warehouses.length > 1 && !warehouses.some((w) => w.id === warehouse) && !warehouses.some((w) => w.isDefault);
  useEffect(() => {
    if (warehouses.length === 1 && warehouse !== warehouses[0]!.id) setActiveWarehouse(warehouses[0]!.id);
  }, [warehouses, warehouse]);

  const cart = usePosCart();
  const { sale } = cart;
  const pay = usePosPayment(sale, cart);

  // ----- Buka / Tutup kasir (card R4): this till's drawer and shift -----
  const till = useTillShiftControls({ who: user?.name || user?.email || "", onLeave: () => navigate("/") });
  const { setShift } = cart;
  useEffect(() => setShift(till.shiftId), [setShift, till.shiftId]);

  const { actions: orderActions, dialogs: orderDialogs } = useOrderActions();

  const pickWarehouse = async (id: string) => {
    if (id === warehouse) return;
    await cart.discard();
    setActiveWarehouse(id);
    void qc.invalidateQueries();
  };

  // ----- arrival: kept draft, Tebus, Duplikat -----
  const arrived = useRef(false);
  useEffect(() => {
    if (arrived.current || gateOpen || !warehousesQ.data) return;
    arrived.current = true;
    const attachRx = params.get("attachRx") ?? "";
    const copy = params.get("copy") ?? "";
    const kept = takeResepRoundTrip();
    void (async () => {
      await cart.restore(kept.saleId, attachRx, kept.deferred, { userId: user?.id ?? "", warehouseId: warehouse });
      if (copy) await cart.copyFrom(copy);
      if (attachRx || copy) setParams({}, { replace: true });
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gateOpen, warehousesQ.data]);

  // ----- catalog, stock, search -----
  const catalogQ = useCatalog();
  const stockQ = useStockLevels();
  const catalog = useMemo(() => catalogQ.data ?? [], [catalogQ.data]);
  const [query, setQuery] = useState("");
  // The loaded catalog plus what the server found beyond it (a shop with
  // more than CATALOG_LIMIT products).
  const lookup = useCatalogLookup(catalog, query);
  const products = lookup.products;
  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const stock = useMemo(() => sumStockByProduct(stockQ.data ?? [], features.expiredLotsUnsellable, isoOf(todayOf())), [stockQ.data, features.expiredLotsUnsellable]);
  const [showOOS, setShowOOS] = useState(loadShowOutOfStock);
  const rows = useMemo(() => searchRows(products, stock, query, showOOS), [products, stock, query, showOOS]);
  const hiddenOOS = useMemo(() => (showOOS || rows.length > 0 ? 0 : hiddenOutOfStock(products, stock, query)), [products, stock, query, showOOS, rows.length]);
  const searchRef = useRef<HTMLInputElement>(null);
  const rxRequired = useCallback((id: string) => rxGate && !!productById.get(id)?.prescriptionRequired, [rxGate, productById]);
  const rxMissing = useMemo(() => new Set(rxMissingLines(sale, rxRequired)), [sale, rxRequired]);

  // ----- dialogs -----
  const [picking, setPicking] = useState<"customer" | "rx" | null>(null);
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const [sheet, setSheet] = useState(false);
  const [done, setDone] = useState<Sale | null>(null);
  const [printing, setPrinting] = useState(false);
  const [pendingNav, setPendingNav] = useState<string | null>(null);
  const customerQ = useSaleCustomer(sale?.customerId ?? "");
  const rxQ = useRxOf(sale?.prescriptionId ?? "");
  const doneCustomer = useSaleCustomer(done?.customerId ?? "").data;

  const afterAdd = () => {
    setQuery("");
    searchRef.current?.focus();
  };
  // Menu options (card R6): the pack's options dialog, when it has one.
  const options = usePosOptions(cart, productById, () => {
    setQuery("");
    requestAnimationFrame(() => searchRef.current?.focus());
  });

  // add: one of a unit. A prescription-only medicine with no prescription
  // waits and opens the picker; a unit with no stock here is refused; a dish
  // with options opens the pack's options dialog first (card R6).
  const add = async (productId: string, unitId: string, available?: number, found?: Product) => {
    const p = found ?? productById.get(productId);
    if (!p) return;
    const gate = (s: Sale) => {
      if (rxGate && p.prescriptionRequired && !s.prescriptionId) {
        setWaiting({ productId, unitId, name: p.name });
        setPicking("rx");
        return false;
      }
      // A recipe item never runs out itself (its ingredients may go minus).
      const enough = p.hasRecipe || (available !== undefined ? available >= 1 : Number(stock.get(productId)?.sellable ?? 0n) > 0);
      if (!enough) {
        notify(t(`${K}outOfStock`, { name: p.name }), "warning");
        return false;
      }
      return true;
    };
    if (options.wants(p)) {
      options.open(p, unitId, gate);
      return;
    }
    const ok = await cart.addLine({ productId, productUnitId: unitId, qty: 1 }, gate);
    if (ok) afterAdd();
  };
  const addRow = (r: UnitRow) => void add(r.product.id, r.unit.id, r.available);
  // onEnter: a scanned (or typed) exact SKU first, the loaded catalog then
  // the server; else the lit row.
  const onEnter = async (lit: UnitRow | undefined) => {
    const scanned = await lookup.scan(query);
    if (scanned) {
      void add(scanned.id, baseUnitOf(scanned)?.id ?? "", undefined, scanned);
      return;
    }
    if (lit) addRow(lit);
  };

  const pickRx = async (id: string) => {
    if (!(await cart.attachPrescription(id))) return;
    setPicking(null);
    const w = waiting;
    setWaiting(null);
    if (w && (await cart.addLine({ productId: w.productId, productUnitId: w.unitId, qty: 1 }))) afterAdd();
  };

  // createRx keeps the cart and the waiting product, then opens Resep baru
  // for this customer; coming back attaches the new prescription.
  const createRx = () => {
    const s = cart.currentSale();
    saveResepRoundTrip(s?.id ?? null, waiting ? { productId: waiting.productId, unitId: waiting.unitId } : null);
    cart.keepDraftOnLeave();
    setPicking(null);
    setPendingNav(`/prescriptions/new?returnTo=pos${s?.customerId ? `&patient=${s.customerId}` : ""}`);
  };
  useEffect(() => {
    if (pendingNav == null) return;
    const id = requestAnimationFrame(() => {
      releaseBodyLock();
      navigate(pendingNav);
    });
    return () => cancelAnimationFrame(id);
  }, [pendingNav, navigate]);

  // ----- finish -----
  const problem = finishProblem({
    sale,
    rxMissing: rxMissing.size,
    pay: pay.pay,
    paid: pay.paid,
    credit: pay.credit,
    creditOk: pay.creditOk,
    downPayment: pay.downPayment ?? 0,
  });
  // ----- Bagi bayar + Bayar nanti (card R3; packs with these features) -----
  const orders = usePosOrders(cart, pay, features, {
    onSent: () => {
      setSheet(false);
      requestAnimationFrame(() => searchRef.current?.focus());
    },
    onPaid: (finished) => {
      setDone(finished);
      setSheet(false);
      setQuery("");
    },
  });

  const finish = async () => {
    // Bayar nanti: a new order goes to the kitchen instead (F8 too).
    if (orders.sendsFirst) {
      await orders.send();
      return;
    }
    if (problem === "rx") {
      setPicking("rx");
      return;
    }
    if (problem) {
      if (problem !== "empty") notify(t(`${K}problem.${problem}`), "warning");
      return;
    }
    const req = pay.request();
    const finished = await cart.complete(req.source, req.paid, req.credit);
    if (!finished) return;
    setDone(finished);
    setSheet(false);
    setQuery("");
    pay.reset();
  };
  const next = async () => {
    setDone(null);
    await cart.ensureSale();
    requestAnimationFrame(() => searchRef.current?.focus());
  };
  const print = async () => {
    if (!done) return;
    setPrinting(true);
    try {
      await orderActions.print(done);
    } finally {
      setPrinting(false);
    }
  };

  // ----- leave -----
  const leave = async () => {
    if ((sale?.items.length ?? 0) > 0) {
      const ok = await confirm({
        title: t(`${K}exitTitle`),
        description: t(`${K}exitText`, { n: sale!.items.length }),
        confirmLabel: t(`${K}exitConfirm`),
        destructive: true,
      });
      if (!ok) return;
    }
    if (window.history.length > 1) navigate(-1);
    else navigate("/");
  };

  // ----- keys (while no window is open over the cashier) -----
  const keys = useRef({ finish, leave, picking, done, rx });
  keys.current = { finish, leave, picking, done, rx };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = keys.current;
      if (k.picking || k.done || document.querySelector("[role=alertdialog]")) return;
      // A key pressed inside a window (Escape closing the prescription or
      // customer picker) belongs to that window: the picker may already have
      // closed by the time it reaches here, and Escape would leave the till.
      if (e.target instanceof Element && e.target.closest("[role=dialog],[role=alertdialog]")) return;
      const act: Record<string, (() => void) | undefined> = {
        F2: () => searchRef.current?.focus(),
        F4: () => setPicking("customer"),
        F5: k.rx ? () => setPicking("rx") : undefined,
        F8: () => void k.finish(),
        Escape: () => void k.leave(),
      };
      const run = act[e.key];
      if (!run) return;
      e.preventDefault();
      run();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // ----- printer, today -----
  const connectors = useConnectors().data ?? [];
  const [printer, setPrinter] = useState(savedPrinter);
  useEffect(() => {
    if (!printer || connectors.length === 0) return;
    const { deviceId, printerName } = decodePrinter(printer);
    if (!connectors.some((c) => c.deviceId === deviceId && c.printerNames.includes(printerName))) {
      setPrinter("");
      savePrinter("");
    }
  }, [connectors, printer]);
  const owner = user?.role === Role.OWNER;
  const today = useToday(owner ? "" : (user?.id ?? ""), !!user).data;
  const todayText = today ? t(`${K}today`, { total: money(today.revenue, lang), n: Number(today.saleCount) }) : null;

  if (gateOpen) return <WarehouseGate warehouses={warehouses} onPick={(id) => void pickWarehouse(id)} onExit={() => navigate("/")} />;
  // "Wajib buka kasir" with no open shift: the Kasir waits for Buka kasir.
  if (till.gate)
    return (
      <>
        {till.gate}
        {till.dialogs}
      </>
    );

  const warehouseMenu = <WarehouseMenu warehouses={warehouses} current={warehouse} onPick={(id) => void pickWarehouse(id)} />;
  const search = {
    query,
    onQuery: setQuery,
    rows,
    onEnter,
    onAdd: addRow,
    showOutOfStock: showOOS,
    onShowOutOfStock: (v: boolean) => {
      setShowOOS(v);
      saveShowOutOfStock(v);
    },
    needsRx: (r: UnitRow) => rxGate && r.product.prescriptionRequired && !sale?.prescriptionId,
    hiddenOutOfStock: hiddenOOS,
    loading: catalogQ.isPending,
  };
  const panel = (
    <CartPanel
      sale={sale}
      cart={cart}
      pay={pay}
      pharmacy={rx}
      customer={customerQ.data}
      rx={rxQ.data}
      products={productById}
      rxMissing={rxMissing}
      problem={problem}
      onPickCustomer={() => setPicking("customer")}
      onAttachRx={() => setPicking("rx")}
      onFinish={() => void finish()}
      onSplit={orders.split}
      open={orders.panel}
      onEditOptions={options.edit}
    />
  );
  const items = sale?.items.reduce((n, i) => n + i.qty, 0) ?? 0;

  return (
    <Box minH="100dvh" h={phone ? undefined : "100dvh"} overflow={phone ? undefined : "hidden"} bg="page" display="flex" flexDirection="column" data-testid="cashier">
      {phone ? (
        <>
          <PhoneSearch {...search} warehouse={warehouseMenu} shift={till.compactChip} onExit={() => void leave()} />
          <Box h="24" />
          <PhoneCart items={items} total={sale?.total ?? 0n} open={sheet} onOpenChange={setSheet}>
            {panel}
          </PhoneCart>
        </>
      ) : (
        <>
          <CashierBar
            warehouse={warehouseMenu}
            shift={till.chip}
            printer={
              <PrinterMenu
                connectors={connectors}
                value={printer}
                onPick={(v) => {
                  setPrinter(v);
                  savePrinter(v);
                }}
              />
            }
            user={user?.name || user?.email || ""}
            today={todayText}
            onExit={() => void leave()}
          />
          <Grid templateColumns={{ md: "minmax(0, 1fr) 24rem", lg: "minmax(0, 1fr) 28rem" }} templateRows="minmax(0, 1fr)" flex="1" minH="0">
            <Box display="flex" flexDirection="column" p="5" gap="4" minH="0" overflowY="auto">
              <ProductSearch {...search} inputRef={searchRef} />
              <Box mt="auto">
                <KeyHints pharmacy={rx} />
              </Box>
            </Box>
            <Box bg="surface" borderStartWidth="1px" borderColor="border" minH="0" display="flex" flexDirection="column" overflow="hidden">
              {panel}
            </Box>
          </Grid>
        </>
      )}
      <CustomerDialog open={picking === "customer"} onClose={() => setPicking(null)} onPick={(c) => void cart.setCustomer(c?.id ?? "")} />
      <RxDialog
        open={picking === "rx"}
        customerId={sale?.customerId ?? ""}
        customerName={customerQ.data?.name ?? ""}
        waiting={waiting?.name ?? ""}
        productName={(id) => productById.get(id)?.name ?? "…"}
        onClose={() => {
          setPicking(null);
          setWaiting(null);
        }}
        onPick={(id) => void pickRx(id)}
        onCreate={createRx}
      />
      <SplitDialog {...orders.splitDialog} total={Number(sale?.total ?? 0n)} />
      {options.dialog}
      <DoneDialog
        sale={done}
        customer={doneCustomer?.name ?? ""}
        printing={printing}
        onPrint={() => void print()}
        onWa={() => done && void orderActions.sendWa(done)}
        onNext={() => void next()}
      />
      {orderDialogs}
      {till.dialogs}
    </Box>
  );
}
