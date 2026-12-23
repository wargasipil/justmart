import { Badge, Box, Button, Flex, Grid, IconButton, Menu, Portal, SimpleGrid, Stack, Text, useBreakpointValue } from "@chakra-ui/react";
import { confirm, EmptyState, QuickFilter } from "@wargasipil/san-ui-kit";
import { notify } from "../../../core/lib/notify";
import { useQueryClient } from "@tanstack/react-query";
import { BanIcon, BikeIcon, EllipsisVerticalIcon, LayoutGridIcon, LogOutIcon, ShoppingBagIcon, ShoppingCartIcon, UserIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router";

import { Role } from "@gen/auth_iface/v1/policy_pb";
import type { Sale } from "@gen/pos_iface/v1/sale_pb";
import type { DiningTable } from "@gen/pos_iface/v1/table_pb";

import { MK } from "../kitchen/model";
import { ReadyButton } from "../kitchen/ReadyButton";
import { useAuth } from "../../../core/lib/auth";
import { money } from "../../../core/routes/pos/words";
import { useLang } from "../../../core/routes/suppliers/format";
import { BottomBar, TopBar } from "../kasir/parts/Phone";
import { cardState, minutesOpen } from "./model";
import { type BillAction, BillActions, BillBody, BillTabs, TableHead } from "./parts/BillPanel";
import { GuestsDialog, PayDialog, PickTableDialog, PreBillDialog } from "./parts/Dialogs";
import { SplitBillDialog } from "./parts/SplitBillDialog";
import { TableCard } from "./parts/TableCard";
import {
  MT,
  useCloseTable,
  useFloor,
  useMergeTables,
  useMoveTable,
  useOpenTable,
  useRequestBill,
  useSetGuests,
  useSplitBill,
  useSplitEqual,
  useTable,
} from "./queries";

const nowSec = () => Math.floor(Date.now() / 1000);

// MejaPage is the restaurant's Meja (card R7, mockup resto_meja_1): a
// full-screen work mode beside the Kasir. Tables as a simple card grid per
// area (white free / indigo taken / amber open longer than the setting), the
// selected table's bill on the right with Tambah menu, Pindah meja, Gabung
// meja, Pisah bill, Cetak bill and Bayar. On a phone it is the Pelayan's home:
// the tables of an area, then a table's screen ending in Minta bill +
// Tambah menu. A Pelayan never sees Bayar (the server refuses the money RPCs).
export default function MejaPage() {
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { user } = useAuth();
  const waiter = user?.role === Role.WAITER;
  const canPay = !waiter;
  const phone = useBreakpointValue({ base: true, md: false }, { ssr: false }) ?? false;
  const [params, setParams] = useSearchParams();
  const selectedId = params.get("t") ?? "";
  const select = (id: string) => setParams(id ? { t: id } : {}, { replace: !phone });

  const floorQ = useFloor();
  const floor = floorQ.data;
  const areas = useMemo(() => floor?.areas ?? [], [floor]);
  const tables = useMemo(() => floor?.tables ?? [], [floor]);
  const tooLong = floor?.openTooLongMinutes ?? 90;
  const [area, setArea] = useState("");
  useEffect(() => {
    if (areas.length > 0 && !areas.some((a) => a.id === area)) setArea(areas[0]!.id);
  }, [areas, area]);
  const [now, setNow] = useState(nowSec);
  useEffect(() => {
    const h = setInterval(() => setNow(nowSec()), 30_000);
    return () => clearInterval(h);
  }, []);

  const selected = tables.find((x) => x.id === selectedId) ?? null;
  const tableQ = useTable(selected && selected.billCount > 0 ? selected.id : "");
  const bills = useMemo(() => (selected && selected.billCount > 0 ? (tableQ.data?.bills ?? []) : []), [selected, tableQ.data]);
  const [billId, setBillId] = useState("");
  const bill: Sale | null = bills.find((b) => b.id === billId) ?? bills[0] ?? null;
  useEffect(() => {
    if (bills.length > 0 && !bills.some((b) => b.id === billId)) setBillId(bills[0]!.id);
  }, [bills, billId]);

  // ----- actions -----
  const open = useOpenTable();
  const setGuests = useSetGuests();
  const move = useMoveTable();
  const merge = useMergeTables();
  const split = useSplitBill();
  const equal = useSplitEqual();
  const ask = useRequestBill();
  const close = useCloseTable();
  const [opening, setOpening] = useState<DiningTable | null>(null);
  const [guestsOf, setGuestsOf] = useState<DiningTable | null>(null);
  const [pick, setPick] = useState<"move" | "merge" | null>(null);
  const [splitting, setSplitting] = useState<Sale | null>(null);
  const [paying, setPaying] = useState<Sale | null>(null);
  const [preBill, setPreBill] = useState<Sale | null>(null);

  const tapTable = (x: DiningTable) => {
    if (x.billCount === 0) setOpening(x);
    else select(x.id);
  };
  const act = async (a: BillAction) => {
    if (!selected || !bill) return;
    switch (a) {
      case "add":
        navigate(`/tables/${selected.id}/bill/${bill.id}`);
        return;
      case "move":
      case "merge":
        setPick(a);
        return;
      case "split":
        setSplitting(bill);
        return;
      case "unsplit":
        await equal.mutateAsync({ saleId: bill.id, parts: 0 }).catch(() => null);
        return;
      case "print":
        setPreBill(bill);
        return;
      case "pay":
        setPaying(bill);
        return;
      case "askBill":
        // The button turns into "Bill diminta" (no toast over it).
        await ask.mutateAsync({ saleId: bill.id }).catch(() => null);
        return;
      case "guests":
        setGuestsOf(selected);
        return;
      case "close": {
        const ok = await confirm({ title: t(`${MT}closeTitle`, { name: selected.name }), description: t(`${MT}closeText`), confirmLabel: t(`${MT}closeTable`), destructive: true });
        if (ok && (await close.mutateAsync({ tableId: selected.id }).catch(() => null))) select("");
        return;
      }
    }
  };
  const onPick = async (target: DiningTable) => {
    if (!selected) return;
    const mode = pick;
    setPick(null);
    if (mode === "move") {
      const r = await move.mutateAsync({ fromTableId: selected.id, toTableId: target.id }).catch(() => null);
      if (r) {
        notify(t(`${MT}moved`, { from: selected.name, to: target.name }), "success");
        select(target.id);
      }
    } else if (mode === "merge") {
      // The picked table's dishes join this one.
      const r = await merge.mutateAsync({ fromTableId: target.id, intoTableId: selected.id }).catch(() => null);
      if (r) notify(t(`${MT}merged`, { from: target.name, to: selected.name }), "success");
    }
  };

  // ----- pieces -----
  const shown = tables.filter((x) => x.areaId === area);
  const counts = (id: string) => tables.filter((x) => x.areaId === id).length;
  const legend = useMemo(() => {
    const c = { free: 0, taken: 0, long: 0 };
    for (const x of shown) c[cardState(x, now, tooLong)]++;
    return c;
  }, [shown, now, tooLong]);
  const chips = (
    <QuickFilter
      label={t(`${MT}areas`)}
      items={areas.map((a) => ({ value: a.id, label: a.name, count: counts(a.id) }))}
      value={area}
      onValueChange={({ value }) => setArea(value)}
      phone="chips"
      data-testid="meja-areas"
    />
  );
  const grid = (
    <SimpleGrid columns={{ base: 3, md: 4, xl: 5 }} gap={{ base: "2", md: "3" }} data-testid="meja-grid">
      {shown.map((x) => (
        <TableCard key={x.id} table={x} state={cardState(x, now, tooLong)} nowSec={now} selected={x.id === selectedId} onClick={() => tapTable(x)} />
      ))}
    </SimpleGrid>
  );
  const emptyFloor = !floorQ.isPending && areas.length === 0 && (
    <EmptyState.Root size="lg" mt="10" data-testid="meja-empty">
      <EmptyState.Indicator>
        <LayoutGridIcon />
      </EmptyState.Indicator>
      <EmptyState.Title>{t(`${MT}noTables`)}</EmptyState.Title>
      <EmptyState.Description>{t(waiter ? `${MT}noTablesWaiter` : `${MT}noTablesHint`)}</EmptyState.Description>
      {!waiter && (
        <Button size="sm" variant="outline" onClick={() => navigate("/settings?section=tables")} data-testid="meja-setup">
          {t(`${MT}setupLink`)}
        </Button>
      )}
    </EmptyState.Root>
  );
  const nextLabel = String.fromCharCode(65 + bills.length);

  const dialogs = (
    <>
      <GuestsDialog
        table={opening}
        mode="open"
        onClose={() => setOpening(null)}
        onSubmit={async (n) => {
          const target = opening!;
          const r = await open.mutateAsync({ tableId: target.id, guestCount: n }).catch(() => null);
          if (!r) return false;
          setOpening(null);
          select(target.id);
          return true;
        }}
      />
      <GuestsDialog
        table={guestsOf}
        mode="change"
        onClose={() => setGuestsOf(null)}
        onSubmit={async (n) => {
          const r = await setGuests.mutateAsync({ tableId: guestsOf!.id, guestCount: n }).catch(() => null);
          if (!r) return false;
          setGuestsOf(null);
          return true;
        }}
      />
      <PickTableDialog open={pick !== null} mode={pick ?? "move"} from={selected} areas={areas} tables={tables} onClose={() => setPick(null)} onPick={(x) => void onPick(x)} />
      <SplitBillDialog
        bill={splitting}
        tableName={selected?.name ?? ""}
        guests={selected?.guestCount ?? 2}
        nextLabel={nextLabel}
        busy={split.isPending || equal.isPending}
        onClose={() => setSplitting(null)}
        onSplit={(lines) =>
          void split.mutateAsync({ saleId: splitting!.id, lines }).then(
            (r) => {
              // The bill tabs show the new bill (no toast over the buttons).
              setSplitting(null);
              const last = r.bills[r.bills.length - 1];
              if (last) setBillId(last.id);
            },
            () => null,
          )
        }
        onEqual={(parts) =>
          void equal.mutateAsync({ saleId: splitting!.id, parts }).then(
            () => setSplitting(null),
            () => null,
          )
        }
      />
      <PayDialog
        bill={paying}
        tableName={selected?.name ?? ""}
        onClose={() => setPaying(null)}
        onPaid={({ change }) => {
          setPaying(null);
          // The card and the parts show a payment; only change is worth a
          // toast (the cashier hands it over).
          if (change > 0n) notify(t(`${MT}paidChange`, { change: money(change, lang) }), "success");
          void qc.invalidateQueries({ queryKey: ["tables"] });
        }}
      />
      <PreBillDialog bill={preBill} tableName={selected?.name ?? ""} shop={t("app.name")} onClose={() => setPreBill(null)} />
    </>
  );

  // ----- phone: the Pelayan's home and a table's screen -----
  if (phone) {
    if (selected && selected.billCount > 0) {
      const fired = bill ? bill.items.reduce((n, it) => n + Math.min(it.firedQty, it.qty), 0) : 0;
      const qty = bill ? bill.items.reduce((n, it) => n + it.qty, 0) : 0;
      return (
        <Box minH="100dvh" bg="page" data-testid="meja" data-view="table">
          <TopBar
            title={`${t(`${MT}tableTitle`, { name: selected.name })} · ${t(`${MT}guests`, { n: selected.guestCount })}`}
            back="back"
            onBack={() => navigate(-1)}
            end={<PhoneTableMenu onAction={(a) => void act(a)} canClose={selected.itemCount === 0} canSplit={!!bill && bill.items.length > 0} />}
          />
          <Stack gap="3" p="3" pb="28">
            <Box bg={cardState(selected, now, tooLong) === "long" ? "orange.subtle" : "brand.subtle/40"} rounded="lg" p="3" borderWidth="1px" borderColor="border" data-testid="table-summary">
              <Flex justify="space-between">
                <Text fontWeight="bold">{t(`${MT}openedFor`, { n: minutesOpen(selected, now) })}</Text>
                <Text fontWeight="semibold">{money(selected.total, lang)}</Text>
              </Flex>
              <Text textStyle="xs" color="ink.muted">
                {[selected.waiterName, t(`${MT}items`, { n: qty }), t(`${MT}inKitchen`, { n: fired })].filter(Boolean).join(" · ")}
              </Text>
            </Box>
            <BillTabs bills={bills} value={bill?.id ?? ""} onChange={setBillId} />
            {bill && (
              <Box bg="surface" rounded="lg" borderWidth="1px" borderColor="border" px="3" pb="3">
                <BillBody bill={bill} />
              </Box>
            )}
          </Stack>
          <BottomBar>
            <SimpleGrid columns={2} gap="2">
              {canPay ? (
                <Button size="lg" variant="outline" disabled={!bill || bill.items.length === 0} onClick={() => void act("pay")} data-testid="bill-pay">
                  {t(`${MT}pay`)}
                </Button>
              ) : (
                <Button size="lg" variant="outline" disabled={!bill || bill.items.length === 0 || bill.billRequestedAt > 0n} onClick={() => void act("askBill")} data-testid="bill-ask">
                  {t(bill && bill.billRequestedAt > 0n ? `${MT}billAsked` : `${MT}askBill`)}
                </Button>
              )}
              <Button size="lg" colorPalette="brand" disabled={!bill || (bill.partsPaid > 0)} onClick={() => void act("add")} data-testid="bill-add">
                {t(`${MT}addMenu`)}
              </Button>
            </SimpleGrid>
          </BottomBar>
          {dialogs}
        </Box>
      );
    }
    const areaName = areas.find((a) => a.id === area)?.name ?? "";
    return (
      <Box minH="100dvh" bg="page" data-testid="meja" data-view="floor">
        <TopBar
          title={areaName ? `${t(`${MT}title`)} · ${areaName}` : t(`${MT}title`)}
          back="close"
          onBack={() => navigate(waiter ? "/profile" : "/")}
          end={
            <Flex gap="1" align="center">
              <ReadyButton size="xs" onOpen={(o) => o.tableId && select(o.tableId)} />
              <IconButton variant="ghost" size="sm" aria-label={t(`${MK}voidLog`)} onClick={() => navigate("/voids")} data-testid="meja-voids">
                <BanIcon />
              </IconButton>
              <IconButton variant="ghost" size="sm" aria-label={t(`${MT}account`)} onClick={() => navigate("/profile")} data-testid="meja-account">
                <UserIcon />
              </IconButton>
            </Flex>
          }
        />
        <Stack gap="3" p="3" pb="24">
          {chips}
          {emptyFloor || grid}
          <Text textStyle="xs" color="ink.muted" textAlign="center">
            {t(`${MT}tapFree`)}
          </Text>
        </Stack>
        {dialogs}
      </Box>
    );
  }

  // ----- desktop -----
  return (
    <Box h="100dvh" overflow="hidden" bg="page" display="flex" flexDirection="column" data-testid="meja" data-view="desktop">
      <Flex as="header" align="center" gap="3" px="4" h="14" bg="surface" borderBottomWidth="1px" borderColor="border" flexShrink={0}>
        <Flex boxSize="8" rounded="md" bg="ink" color="surface" align="center" justify="center">
          <LayoutGridIcon size={18} />
        </Flex>
        <Text as="h1" fontWeight="bold" textStyle="lg">
          {t(`${MT}title`)}
        </Text>
        <Badge variant="subtle" colorPalette="gray" size="lg" rounded="full">
          <UserIcon />
          {user?.name || user?.email}
        </Badge>
        <Flex ms="auto" gap="2">
          <ReadyButton onOpen={(o) => o.tableId && select(o.tableId)} />
          {/* Card R8: the void log, every role (the Pelayan's way to it). */}
          <IconButton size="sm" variant="outline" aria-label={t(`${MK}voidLog`)} onClick={() => navigate("/voids")} data-testid="meja-voids">
            <BanIcon />
          </IconButton>
          {canPay && (
            <Button size="sm" variant="outline" onClick={() => navigate("/pos")} data-testid="meja-kasir">
              <ShoppingCartIcon />
              {t(`${MT}kasir`)}
            </Button>
          )}
          {/* A Pelayan's home IS Meja: their way out is the account page. */}
          <Button size="sm" variant="outline" onClick={() => navigate(waiter ? "/profile" : "/")} data-testid="meja-exit">
            <LogOutIcon />
            {t(`${MT}exit`)}
          </Button>
        </Flex>
      </Flex>
      <Grid templateColumns={{ md: "minmax(0, 1fr) 22rem", lg: "minmax(0, 1fr) 26rem" }} templateRows="minmax(0, 1fr)" flex="1" minH="0">
        <Box display="flex" flexDirection="column" p="5" gap="4" minH="0" overflowY="auto">
          <Flex align="center" gap="3" wrap="wrap">
            <Box flex="1" minW="0">
              {chips}
            </Box>
            <Flex gap="3" textStyle="xs" color="ink.muted" data-testid="meja-legend">
              <Legend colour="surface" border="border" label={t(`${MT}legendFree`, { n: legend.free })} />
              <Legend colour="brand.solid" label={t(`${MT}legendTaken`, { n: legend.taken })} />
              <Legend colour="orange.solid" label={t(`${MT}legendLong`, { n: legend.long, min: tooLong })} />
            </Flex>
          </Flex>
          {emptyFloor || grid}
          <Flex mt="auto" pt="2" align="center" gap="2">
            {canPay && (
              <>
                <Button size="sm" variant="outline" onClick={() => navigate("/pos")} data-testid="meja-takeaway">
                  <ShoppingBagIcon />
                  {t(`${MT}takeaway`)}
                  <Badge size="sm" colorPalette="brand">
                    {floor?.takeawayOpen ?? 0}
                  </Badge>
                </Button>
                <Button size="sm" variant="outline" onClick={() => navigate("/pos")} data-testid="meja-ojol">
                  <BikeIcon />
                  {t(`${MT}ojol`)}
                  <Badge size="sm" colorPalette="brand">
                    {floor?.ojolOpen ?? 0}
                  </Badge>
                </Button>
              </>
            )}
            <Text ms="auto" textStyle="xs" color="ink.muted">
              {t(`${MT}tapFree`)}
            </Text>
          </Flex>
        </Box>
        <Box bg="surface" borderStartWidth="1px" borderColor="border" minH="0" display="flex" flexDirection="column" overflow="hidden" data-testid="meja-panel">
          {selected && selected.billCount > 0 && bill ? (
            <>
              <Stack gap="3" px="4" pt="3" pb="3" borderBottomWidth="1px" borderColor="border">
                <TableHead table={selected} nowSec={now} onMenu={(a) => void act(a)} canClose={selected.itemCount === 0} />
                <BillTabs bills={bills} value={bill.id} onChange={setBillId} />
              </Stack>
              <Box px="4" pb="3" flex="1" minH="0" overflowY="auto">
                <BillBody bill={bill} />
              </Box>
              <Box px="4" py="3" borderTopWidth="1px" borderColor="border">
                <BillActions bill={bill} canPay={canPay} onAction={(a) => void act(a)} />
              </Box>
            </>
          ) : (
            <EmptyState.Root size="sm" my="auto" data-testid="meja-no-table">
              <EmptyState.Indicator>
                <LayoutGridIcon />
              </EmptyState.Indicator>
              <EmptyState.Title>{t(`${MT}pickTable`)}</EmptyState.Title>
              <EmptyState.Description>{t(`${MT}pickTableHint`)}</EmptyState.Description>
            </EmptyState.Root>
          )}
        </Box>
      </Grid>
      {dialogs}
    </Box>
  );
}

function Legend({ colour, border, label }: { colour: string; border?: string; label: string }) {
  return (
    <Flex align="center" gap="1.5">
      <Box boxSize="3" rounded="sm" bg={colour} borderWidth={border ? "1px" : undefined} borderColor={border} />
      <Text>{label}</Text>
    </Flex>
  );
}

// PhoneTableMenu: the table screen's "..." on a phone.
function PhoneTableMenu({ onAction, canClose, canSplit }: { onAction(a: BillAction): void; canClose: boolean; canSplit: boolean }) {
  const { t } = useTranslation();
  return (
    <Menu.Root positioning={{ placement: "bottom-end" }}>
      <Menu.Trigger asChild>
        <IconButton variant="ghost" size="sm" aria-label={t(`${MT}tableMenu`)} data-testid="table-menu">
          <EllipsisVerticalIcon />
        </IconButton>
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner>
          <Menu.Content minW="48">
            <Menu.Item value="move" onClick={() => onAction("move")} data-testid="menu-move">
              {t(`${MT}moveTable`)}
            </Menu.Item>
            <Menu.Item value="merge" onClick={() => onAction("merge")} data-testid="menu-merge">
              {t(`${MT}mergeTable`)}
            </Menu.Item>
            {canSplit && (
              <Menu.Item value="split" onClick={() => onAction("split")} data-testid="menu-split">
                {t(`${MT}splitBill`)}
              </Menu.Item>
            )}
            <Menu.Item value="print" onClick={() => onAction("print")}>
              {t(`${MT}printBill`)}
            </Menu.Item>
            <Menu.Item value="guests" onClick={() => onAction("guests")}>
              {t(`${MT}changeGuests`)}
            </Menu.Item>
            {canClose && (
              <Menu.Item value="close" color="fg.error" onClick={() => onAction("close")} data-testid="table-close">
                {t(`${MT}closeTable`)}
              </Menu.Item>
            )}
          </Menu.Content>
        </Menu.Positioner>
      </Portal>
    </Menu.Root>
  );
}
