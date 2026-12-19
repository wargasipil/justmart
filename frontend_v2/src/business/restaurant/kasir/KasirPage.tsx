import { Box, Grid, Stack } from "@chakra-ui/react";
import { confirm } from "@wargasipil/san-ui-kit";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { Role } from "@gen/auth_iface/v1/policy_pb";

import { useAuth } from "../../../core/lib/auth";
import { decodePrinter, savedPrinter, savePrinter } from "../../../core/lib/printer";
import { setActiveWarehouse, useActiveWarehouse } from "../../../core/lib/warehouse";
import { useOrderActions } from "../../../core/routes/orders/useOrderActions";
import { CashierBar, PrinterMenu, WarehouseGate, WarehouseMenu } from "../../../core/routes/pos/parts/Bar";
import { CustomerDialog, DoneDialog } from "../../../core/routes/pos/parts/Dialogs";
import { OpenOrderList, type OrderTab, OrderTabs } from "../../../core/routes/pos/parts/OpenOrders";
import { SplitDialog } from "../../../core/routes/pos/parts/SplitDialog";
import { useConnectors, useSaleCustomer, useToday } from "../../../core/routes/pos/queries";
import { money } from "../../../core/routes/pos/words";
import { useTillShiftControls } from "../../../core/routes/shifts/parts/TillShift";
import { useMyWarehouses } from "../../../core/routes/stock/queries";
import { useLang } from "../../../core/routes/suppliers/format";
import { BillLines, BillTotals, OrderHead, OrderTypes } from "./parts/Bill";
import { KasirKeys } from "./parts/Keys";
import { MenuGrid } from "./parts/MenuGrid";
import { PayBlock } from "./parts/PayBlock";
import { PhoneKasir } from "./parts/Phone";
import { KR, useKasir } from "./useKasir";
import { useBatalQty } from "../kitchen/useBatalQty";
import { ChannelPicker } from "../channels/ChannelPicker";

// KasirPage is the restaurant pack's own Kasir (card R5, mockup
// resto_kasir_1), mounted at /pos in place of core's cashier: a full-screen
// work mode (no sidebar) for counter service. Left: the search (F2), the
// category chips and the photo grid (Habis, Sisa N, the count already in the
// bill, the "..." Habis switch). Right: the order's queue number and name,
// Makan di sini / Bawa pulang / Ojol (F3), the dishes with their options and
// notes, Servis, the TOTAL and, pinned, Tunai / QRIS / Kartu with the cash
// handed over and the change, then one solid button: "Bayar & kirim ke
// dapur" (Bayar dulu) or "Kirim ke dapur" (Bayar nanti), and Bagi bayar. On a
// phone: Menu -> Pesanan -> Bayar. It reuses core's cart, shift, receipt and
// split pieces; nothing here is a branch in core.
export default function KasirPage() {
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { user } = useAuth();
  const k = useKasir();
  const { cart, sale } = k;

  // ----- warehouse (as core's cashier) -----
  const warehousesQ = useMyWarehouses();
  const warehouses = useMemo(() => warehousesQ.data ?? [], [warehousesQ.data]);
  const warehouse = useActiveWarehouse();
  const gateOpen = !!warehousesQ.data && warehouses.length > 1 && !warehouses.some((w) => w.id === warehouse) && !warehouses.some((w) => w.isDefault);
  useEffect(() => {
    if (warehouses.length === 1 && warehouse !== warehouses[0]!.id) setActiveWarehouse(warehouses[0]!.id);
  }, [warehouses, warehouse]);
  const pickWarehouse = async (id: string) => {
    if (id === warehouse) return;
    await cart.discard();
    setActiveWarehouse(id);
    void qc.invalidateQueries();
  };
  // A fresh order is ready on arrival.
  const arrived = useRef(false);
  useEffect(() => {
    if (arrived.current || gateOpen || !warehousesQ.data) return;
    arrived.current = true;
    void cart.ensureSale();
  }, [gateOpen, warehousesQ.data, cart]);

  // ----- shift, printer, today -----
  const till = useTillShiftControls({ who: user?.name || user?.email || "", onLeave: () => navigate("/") });
  const { setShift } = cart;
  useEffect(() => setShift(till.shiftId), [setShift, till.shiftId]);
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
  const todayText = today ? t("v2.pos.today", { total: money(today.revenue, lang), n: Number(today.saleCount) }) : null;
  const { actions: orderActions, dialogs: orderDialogs } = useOrderActions();
  const [printing, setPrinting] = useState(false);
  const print = async () => {
    if (!k.done) return;
    setPrinting(true);
    try {
      await orderActions.print(k.done);
    } finally {
      setPrinting(false);
    }
  };
  const [customerOpen, setCustomerOpen] = useState(false);
  const customerQ = useSaleCustomer(k.done?.customerId ?? "");
  const [tab, setTab] = useState<OrderTab>("new");

  // ----- leave -----
  const leave = async () => {
    if ((sale?.items.length ?? 0) > 0 && !k.sent) {
      const ok = await confirm({
        title: t("v2.pos.exitTitle"),
        description: t("v2.pos.exitText", { n: sale!.items.length }),
        confirmLabel: t("v2.pos.exitConfirm"),
        destructive: true,
      });
      if (!ok) return;
    }
    if (window.history.length > 1) navigate(-1);
    else navigate("/");
  };
  const clear = async () => {
    const ok = await confirm({ title: t(`${KR}clearTitle`), description: t(`${KR}clearText`), confirmLabel: t(`${KR}clear`), destructive: true });
    if (!ok) return;
    await cart.discard();
    await cart.ensureSale();
  };

  // ----- keys (while no window is open over the till) -----
  const keys = useRef({ k, leave });
  keys.current = { k, leave };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const { k: cur, leave: out } = keys.current;
      if (cur.done || document.querySelector("[role=alertdialog]")) return;
      if (e.target instanceof Element && e.target.closest("[role=dialog],[role=alertdialog]")) return;
      const act: Record<string, (() => void) | undefined> = {
        F2: () => cur.searchRef.current?.focus(),
        F3: () => cur.cycleKind(),
        F4: () => cur.nameRef.current?.focus(),
        F8: () => cur.finish(),
        Escape: () => void out(),
      };
      const run = act[e.key];
      if (!run) return;
      e.preventDefault();
      run();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Card R8: lowering a dish the kitchen already has asks for BATAL first.
  const batal = useBatalQty(cart);

  if (gateOpen) return <WarehouseGate warehouses={warehouses} onPick={(id) => void pickWarehouse(id)} onExit={() => navigate("/")} />;
  if (till.gate)
    return (
      <>
        {till.gate}
        {till.dialogs}
      </>
    );

  const warehouseMenu = <WarehouseMenu warehouses={warehouses} current={warehouse} onPick={(id) => void pickWarehouse(id)} />;
  const categoryName = (id: string) => k.chips.find((c) => c.value === id)?.label ?? "";
  const grid = {
    chips: k.chips,
    chip: k.chip,
    onChip: k.setChip,
    query: k.query,
    onQuery: k.setQuery,
    onEnter: k.onEnter,
    products: k.shown,
    stateOf: k.stateOf,
    counts: k.counts,
    colourOf: k.colourOf,
    categoryName,
    onAdd: (id: string) => void k.add(id),
    loading: k.loading,
  };
  const head = (
    <OrderHead
      queueNo={sale?.queueNo ?? 0}
      name={k.name}
      onName={k.setName}
      onCommit={k.commitName}
      nameRef={k.nameRef}
      onCustomer={() => setCustomerOpen(true)}
      onClear={k.sent ? undefined : () => void clear()}
    />
  );
  const lines = <BillLines sale={sale} products={k.productById} onQty={batal.onQty} onEdit={k.options.edit} />;
  const waiting = k.payLater ? <OpenOrderList orders={k.openOrders} now={Date.now()} onOpen={(o) => void k.openOrder(o).then(() => setTab("new"))} /> : null;

  return (
    <Box minH="100dvh" h={k.phone ? undefined : "100dvh"} overflow={k.phone ? undefined : "hidden"} bg="page" display="flex" flexDirection="column" data-testid="cashier" data-kasir="resto">
      {k.phone ? (
        <PhoneKasir k={k} grid={grid} head={head} lines={lines} waiting={waiting} warehouse={warehouses.length > 1 ? warehouseMenu : null} shift={till.compactChip} onExit={() => void leave()} />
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
          <Grid templateColumns={{ md: "minmax(0, 1fr) 22rem", lg: "minmax(0, 1fr) 26rem" }} templateRows="minmax(0, 1fr)" flex="1" minH="0">
            <Box display="flex" flexDirection="column" p="5" gap="4" minH="0" overflowY="auto">
              <MenuGrid {...grid} inputRef={k.searchRef} />
              <Box mt="auto" pt="2">
                <KasirKeys />
              </Box>
            </Box>
            <Box bg="surface" borderStartWidth="1px" borderColor="border" minH="0" display="flex" flexDirection="column" overflow="hidden" data-testid="kasir-bill">
              {k.payLater && (
                <Box px="4" pt="3">
                  <OrderTabs value={tab} waiting={k.openOrders.length} onChange={setTab} />
                </Box>
              )}
              {tab === "waiting" && k.payLater ? (
                <Box p="4" flex="1" minH="0" overflowY="auto">
                  {waiting}
                </Box>
              ) : (
                <>
                  <Stack gap="3" px="4" pt="3" pb="2" borderBottomWidth="1px" borderColor="border">
                    {head}
                    <OrderTypes value={k.kind} onChange={k.pickKind} />
                    {k.kind === "ojol" && (
                      <ChannelPicker channels={k.channels} value={k.channelId} onChange={k.setChannel} ref_={k.channelRef} onRef={k.setChannelRef} onRefCommit={k.commitRef} />
                    )}
                  </Stack>
                  <Box px="4" flex="1" minH="0" overflowY="auto">
                    {lines}
                  </Box>
                  <Stack gap="2.5" px="4" pt="3" pb="3" borderTopWidth="1px" borderColor="border" bg="surface" data-testid="kasir-pay">
                    <BillTotals sale={sale} items={k.items} />
                    <PayBlock k={k} />
                  </Stack>
                </>
              )}
            </Box>
          </Grid>
        </>
      )}
      <CustomerDialog open={customerOpen} onClose={() => setCustomerOpen(false)} onPick={(c) => void cart.setCustomer(c?.id ?? "")} />
      <SplitDialog {...k.splitDialog} total={k.total} />
      {k.options.dialog}
      {batal.dialog}
      <DoneDialog sale={k.done} customer={customerQ.data?.name ?? ""} printing={printing} onPrint={() => void print()} onWa={() => k.done && void orderActions.sendWa(k.done)} onNext={() => void k.next()} />
      {orderDialogs}
      {till.dialogs}
    </Box>
  );
}
