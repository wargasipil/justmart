import fs from "node:fs";
import path from "node:path";

import type { APIRequestContext, Browser, BrowserContext, Page } from "@playwright/test";

import {
  addDays,
  call,
  createCashier,
  createStockedProduct,
  createWarehouse,
  dayKey,
  marker,
  ownerToken,
  parseDay,
  refund,
  type SaleRec,
  SALES,
  salesFigures,
  sell,
  summaryOf,
  today,
} from "./_saleReport";
import { expect, test } from "./_helpers";

// Analytics headline on a phone: two tiles a row (owner's decision 2026-12-11; ReportHeadline's grid is
// `columns={{ base: 2, lg: 4 }}`, was `{ base: 1, sm: 2, lg: 4 }`), and every SummaryTile's value FITS its tile
// (t_c7578b21: lib/fitFontSize.ts). Driven against the real binary from the user's side.
//
// The rule, per t_66ab4ba5:
//   1. Cash flow by account on a 390x844 phone: 14 tiles, 2 a row (7 rows), no sideways scroll (the height under one
//      screen is pinned in analytics-finance.spec.ts test 8, on that spec's everyday-sized ledger).
//   2. No text of any tile (label, value, caption) reaches past the tile's edges, in id and en.
//   3. The default Sales report on the phone: 6 tiles, 2 a row (3 rows), nothing overflows.
//   4. Desktop (>= 1024, lg): 4 tiles a row, as before.
//   5. The Dashboard's tiles are not part of this change: on a phone they look as they did on the previous green.
// and per t_c7578b21 (the fit), for EVERY SummaryTile:
//   - the value is printed whole on ONE line, minus sign and currency included, inside its value box (the tile's
//     content box): never cut, never past the tile, never broken after the minus sign;
//   - a value too wide for the tile shrinks (never below the label's 12 px), by no more than it needs; one that fits
//     keeps the full 20 px (xl); the tile stays as tall as its neighbours;
//   - the value's `title` is the whole figure, and its text is the figure exactly as before (no added characters);
//   - only a figure too wide even at 12 px puts its currency on a line of its own (no shop figure: the story
//     `TooWideEvenAtTheFloor`, summary-tile-story.spec.ts).
//
// The shop seeded here is BIG on purpose: every one of Cash flow's 14 figures and Sales' money figures is a billion
// rupiah or more (several reach tens of billions, 11 digits), the widest values a tile has to hold. The headline's
// opening balance is exactly Rp 1.234.567.890 (t_66ab4ba5's example). Wider figures (up to 13 digits, negative too)
// are put in with page.route on the summary answer.
//
// Comparing with another build ("as before"): PHONE_TILES_CAPTURE_DIR=<dir> writes what those tests measured;
// PHONE_TILES_BASELINE_DIR=<dir> (a capture of the previous build, same database, nothing in between) makes the test
// compare its own measurement with it. PHONE_TILES_EXPECT_FULL=1 (a database with everyday figures only) asserts that
// every value of test 8's pages keeps the full 20 px.

const FIN = "finance_iface.v1.FinanceService";
const CASH_FLOW = "metrics/finance/accounts";
const PHONE = { width: 390, height: 844 };
const PHONE_360 = { width: 360, height: 780 };
const CAPTURE = process.env.PHONE_TILES_CAPTURE_DIR ?? "";
const BASELINE = process.env.PHONE_TILES_BASELINE_DIR ?? "";
const EXPECT_FULL = process.env.PHONE_TILES_EXPECT_FULL === "1";
/** A value's CSS size (Chakra xl) and the floor the fit never goes below (the label's xs). */
const FULL_PX = 20;
const FLOOR_PX = 12;

type Lang = "en" | "id";
const LANGS: Lang[] = ["id", "en"];

// ---- Cash flow fields, in catalogue order -----------------------------------------------------------------------------

type FieldSpec = { name: string; en: string; id: string };
const F = (name: string, en: string, id: string): FieldSpec => ({ name, en, id });
const CF_FIELDS: FieldSpec[] = [
  F("opening_balance", "Opening balance", "Saldo awal"),
  F("money_in", "Money in", "Uang masuk"),
  F("money_out", "Money out", "Uang keluar"),
  F("closing_balance", "Closing balance", "Saldo akhir"),
  F("sales_in", "Sales in", "Penjualan masuk"),
  F("refunds_out", "Refunds out", "Refund keluar"),
  F("supplier_payments_out", "Supplier payments", "Bayar pemasok"),
  F("transfers_in", "Transfers in", "Transfer masuk"),
  F("transfers_out", "Transfers out", "Transfer keluar"),
  F("capital_in", "Capital in", "Modal masuk"),
  F("capital_out", "Capital out", "Modal keluar"),
  F("adjustments_in", "Adjustments in", "Penyesuaian masuk"),
  F("adjustments_out", "Adjustments out", "Penyesuaian keluar"),
  F("opening_entries_in", "New accounts", "Akun baru"),
];
const SALES_FIELDS: Array<FieldSpec & { json: string; money: boolean }> = [
  { ...F("revenue", "Revenue", "Pendapatan"), json: "revenue", money: true },
  { ...F("cogs", "COGS", "HPP"), json: "cogs", money: true },
  { ...F("profit", "Profit", "Laba"), json: "profit", money: true },
  { ...F("sales_count", "Sales", "Transaksi"), json: "salesCount", money: false },
  { ...F("service_fee", "Service fee", "Biaya jasa"), json: "serviceFee", money: true },
  { ...F("discount", "Discount", "Diskon"), json: "discount", money: true },
];

// ---- days -------------------------------------------------------------------------------------------------------------

const d = (n: number) => dayKey(addDays(today(), n));
const at = (n: number, h: number, mi: number) => {
  const t = today();
  return Math.floor(new Date(t.getFullYear(), t.getMonth(), t.getDate() + n, h, mi).getTime() / 1000);
};
const dayOfUnix = (sec: number) => dayKey(new Date(sec * 1000));

// ---- formatting (Node's Intl and Chromium's agree once the spaces are normalised) ---------------------------------------

const MONEY: Record<Lang, Intl.NumberFormat> = {
  en: new Intl.NumberFormat("en", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }),
  id: new Intl.NumberFormat("id", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }),
};
const WHOLE: Record<Lang, Intl.NumberFormat> = {
  en: new Intl.NumberFormat("en", { maximumFractionDigits: 0 }),
  id: new Intl.NumberFormat("id", { maximumFractionDigits: 0 }),
};
const DAY: Record<Lang, Intl.DateTimeFormat> = {
  en: new Intl.DateTimeFormat("en", { dateStyle: "medium" }),
  id: new Intl.DateTimeFormat("id", { dateStyle: "medium" }),
};
const norm = (s: string) => s.replace(/[\u00a0\u202f]/g, " ").replace(/\s+/g, " ").trim();
const money = (v: number, lang: Lang) => norm(MONEY[lang].format(v));
const dayLabel = (key: string, lang: Lang) => norm(DAY[lang].format(parseDay(key)));

// ---- the big shop -----------------------------------------------------------------------------------------------------

type Kind = "OPENING" | "CAPITAL" | "TRANSFER" | "SALE" | "SALE_REFUND" | "SUPPLIER_PAYMENT" | "ADJUSTMENT";
type AccKey = "A" | "B" | "C";
type Move = { acc: AccKey; day: string; kind: Kind; amount: number };
type Shop = {
  m: string;
  warehouseId: string;
  acc: Record<AccKey, string>;
  moves: Move[];
  sales: Array<{ sale: SaleRec; sign?: number }>;
};

const B1 = 1_234_567_890;

/** One account's Cash flow over [first, last] (never past today), from its moves. */
function accFig(moves: Move[], first: string, last: string): Record<string, number> {
  const tk = d(0);
  const end = last < tk ? last : tk;
  const f: Record<string, number> = Object.fromEntries(CF_FIELDS.map((x) => [x.name, 0]));
  for (const mv of moves) {
    if (mv.day > tk) continue;
    if (mv.day < first) {
      f.opening_balance += mv.amount;
      continue;
    }
    if (mv.day > end) continue;
    const inn = Math.max(mv.amount, 0);
    const out = Math.max(-mv.amount, 0);
    f.money_in += inn;
    f.money_out += out;
    if (mv.kind === "SALE") f.sales_in += mv.amount;
    if (mv.kind === "SALE_REFUND") f.refunds_out += -mv.amount;
    if (mv.kind === "SUPPLIER_PAYMENT") f.supplier_payments_out += -mv.amount;
    if (mv.kind === "OPENING") f.opening_entries_in += mv.amount;
    if (mv.kind === "TRANSFER") {
      f.transfers_in += inn;
      f.transfers_out += out;
    }
    if (mv.kind === "CAPITAL") {
      f.capital_in += inn;
      f.capital_out += out;
    }
    if (mv.kind === "ADJUSTMENT") {
      f.adjustments_in += inn;
      f.adjustments_out += out;
    }
  }
  f.closing_balance = f.opening_balance + f.money_in - f.money_out;
  return f;
}

function cashFlow(shop: Shop, from: string, to: string, accs: AccKey[] = ["A", "B"]): Record<string, number> {
  const figs = accs.map((k) => accFig(shop.moves.filter((x) => x.acc === k), from, to));
  return Object.fromEntries(CF_FIELDS.map((f) => [f.name, figs.reduce((s, x) => s + x[f.name], 0)]));
}

async function entries(request: APIRequestContext, token: string, accountId: string) {
  const r = await call<{ entries?: Array<{ kind: string }> }>(request, token, `${FIN}/ListAccountEntries`, { accountId, limit: 1000 });
  return r.entries ?? [];
}

async function waitEntries(request: APIRequestContext, token: string, accountId: string, kind: string, n: number) {
  await expect
    .poll(async () => (await entries(request, token, accountId)).filter((e) => e.kind === kind).length, {
      timeout: 20_000,
      message: `${n} ${kind} entries on ${accountId}`,
    })
    .toBe(n);
}

let shopP: Promise<Shop> | null = null;
function bigShop(request: APIRequestContext): Promise<Shop> {
  shopP ??= seedBigShop(request);
  return shopP;
}

async function seedBigShop(request: APIRequestContext): Promise<Shop> {
  const owner = await ownerToken(request);
  const m = marker();
  const W = await createWarehouse(request, owner, `PT${m}`, `PT ${m} Gudang`);
  const moves: Move[] = [];
  const push = (acc: AccKey, atSec: number, kind: Kind, amount: number) =>
    moves.push({ acc, day: dayOfUnix(atSec), kind, amount });

  // A (cash) opened before the range, B (bank) inside it: "New accounts" carries B's opening.
  const open = async (key: AccKey, type: string, name: string, opening: number, on: number, extra = {}) => {
    const r = await call<{ account: { id: string } }>(request, owner, `${FIN}/CreateAccount`, {
      type,
      name,
      openingBalance: String(opening),
      openingOn: on,
      ...extra,
    });
    push(key, on, "OPENING", opening);
    return r.account.id;
  };
  const acc: Record<AccKey, string> = {
    A: await open("A", "ACCOUNT_TYPE_CASH", `PT ${m} Kas`, B1, at(-10, 9, 0)),
    B: await open("B", "ACCOUNT_TYPE_BANK", `PT ${m} Bank`, 9_876_543_210, at(-5, 9, 0), {
      provider: "BCA",
      accountNumber: `77${m}`,
    }),
    // C (cash) goes below zero (a Keuangan balance may go negative): its closing balance is -Rp 1.234.567.890.
    C: await open("C", "ACCOUNT_TYPE_CASH", `PT ${m} Minus`, 0, at(-10, 9, 0)),
  };
  const capital = async (key: AccKey, dir: "IN" | "OUT", amount: number, on: number) => {
    await call(request, owner, `${FIN}/RecordCapital`, {
      accountId: acc[key],
      direction: `CAPITAL_DIRECTION_${dir}`,
      amount: String(amount),
      occurredOn: on,
      note: `pt ${m}`,
    });
    push(key, on, "CAPITAL", dir === "IN" ? amount : -amount);
  };
  await capital("A", "IN", 2_000_000_000, at(-4, 10, 0));
  await capital("B", "OUT", 1_000_000_000, at(-3, 10, 0));
  await capital("C", "OUT", B1, at(-3, 11, 0));
  await call(request, owner, `${FIN}/TransferFunds`, {
    fromAccountId: acc.A,
    toAccountId: acc.B,
    amount: String(1_111_111_111),
    occurredOn: at(-2, 10, 0),
    note: `pt ${m}`,
  });
  push("A", at(-2, 10, 0), "TRANSFER", -1_111_111_111);
  push("B", at(-2, 10, 0), "TRANSFER", 1_111_111_111);

  // A supplier paid 1.5 billion from B yesterday.
  const prod = await call<{ product: { id: string } }>(request, owner, "inventory_iface.v1.ProductService/CreateProduct", {
    sku: `PT-PO-${m}`,
    name: `PT PO ${m}`,
    unit: "pcs",
    unitPrice: String(2_000_000_000),
  });
  const sup = await call<{ supplier: { id: string } }>(request, owner, "inventory_iface.v1.SupplierService/CreateSupplier", {
    code: `PT${m}`,
    name: `PT Supplier ${m}`,
  });
  const po = await call<{ order: { id: string; items: Array<{ id: string }> } }>(
    request,
    owner,
    "purchasing_iface.v1.PurchaseOrderService/CreatePurchaseOrder",
    { supplierId: sup.supplier.id, items: [{ productId: prod.product.id, orderedQty: 1, unitCostPrice: String(1_500_000_000) }] },
    W,
  );
  await call(request, owner, "purchasing_iface.v1.PurchaseOrderService/SendPurchaseOrder", { id: po.order.id }, W);
  await call(
    request,
    owner,
    "purchasing_iface.v1.PurchaseReceiptService/CreateReceipt",
    {
      purchaseOrderId: po.order.id,
      lines: [{ purchaseOrderItemId: po.order.items[0].id, qty: 1, batchNumber: `PT-PO-${m}-B`, expiryDate: "2099-12-31" }],
    },
    W,
  );
  await call(request, owner, "purchasing_iface.v1.PurchasePaymentService/PayPurchase", {
    purchaseOrderId: po.order.id,
    amount: String(1_500_000_000),
    accountId: acc.B,
    paidOn: at(-1, 15, 0),
  });
  push("B", at(-1, 15, 0), "SUPPLIER_PAYMENT", -1_500_000_000);

  // Takings: cash into A, non-cash into B. Three billion-rupiah sales today, the last one refunded.
  await call(request, owner, `${FIN}/SetWarehouseAccounts`, { warehouseId: W, cashAccountId: acc.A, nonCashAccountId: acc.B });
  const P1 = await createStockedProduct(request, owner, W, `PT-${m}-P1`, `PT ${m} Satu`, B1, 987_654_321, 5);
  const P2 = await createStockedProduct(request, owner, W, `PT-${m}-P2`, `PT ${m} Dua`, 2_345_678_901, 1_000_000_000, 5);
  const cashier = await createCashier(request, owner, `PT${m}`, [W]);
  const s1 = await sell(request, cashier.token, W, [{ product: P1, qty: 1 }], {
    payment: "PAYMENT_SOURCE_CASH",
    fee: 1_111_111_111,
    cartDiscount: 1_000_000_000,
  });
  const s2 = await sell(request, cashier.token, W, [{ product: P2, qty: 1 }], { payment: "PAYMENT_SOURCE_NON_CASH" });
  const s3 = await sell(request, cashier.token, W, [{ product: P1, qty: 1 }], { payment: "PAYMENT_SOURCE_CASH" });
  push("A", s1.completedAt, "SALE", s1.total);
  push("B", s2.completedAt, "SALE", s2.total);
  push("A", s3.completedAt, "SALE", s3.total);
  const refundedAt = await refund(request, owner, s3.id, true);
  push("A", refundedAt, "SALE_REFUND", -s3.total);

  await waitEntries(request, owner, acc.A, "ENTRY_KIND_SALE", 2);
  await waitEntries(request, owner, acc.A, "ENTRY_KIND_SALE_REFUND", 1);
  await waitEntries(request, owner, acc.B, "ENTRY_KIND_SALE", 1);
  await waitEntries(request, owner, acc.B, "ENTRY_KIND_SUPPLIER_PAYMENT", 1);

  // Counted: A over by Rp 1.234.567.890, B short by a billion.
  const reconcile = async (key: AccKey, diff: number, note: string) => {
    const r0 = await call<{ account: { balance?: string } }>(request, owner, `${FIN}/GetAccount`, { id: acc[key] });
    const book = Number(r0.account.balance ?? 0);
    await call(request, owner, `${FIN}/ReconcileAccount`, { accountId: acc[key], actualBalance: String(book + diff), note });
    push(key, Math.floor(Date.now() / 1000), "ADJUSTMENT", diff);
  };
  await reconcile("A", B1, "found it");
  await reconcile("B", -1_000_000_000, "short");

  const shop: Shop = {
    m,
    warehouseId: W,
    acc,
    moves,
    sales: [{ sale: s1 }, { sale: s2 }, { sale: s3 }, { sale: s3, sign: -1 }],
  };

  // The oracle's balances are the ledger's, and the Sales report has folded the three sales and the refund.
  for (const key of ["A", "B", "C"] as const) {
    const r = await call<{ account: { balance?: string } }>(request, owner, `${FIN}/GetAccount`, { id: acc[key] });
    expect(Number(r.account.balance ?? 0), `${key}: balance = the oracle's`).toBe(
      moves.filter((x) => x.acc === key).reduce((a, x) => a + x.amount, 0),
    );
  }
  const want = salesFigures(shop.sales);
  await expect
    .poll(async () => summaryOf(request, owner, W, SALES, [{ dateRangeFilter: { dateMin: d(-29), dateMax: d(0) } }]), {
      timeout: 20_000,
      message: "the Sales report of the big shop's warehouse",
    })
    .toEqual(want);
  return shop;
}

// ---- measuring the page ------------------------------------------------------------------------------------------------

type Box = { x: number; y: number; w: number; h: number };
type TileGeo = Box & {
  label: string;
  value: string;
  caption: string;
  /** Text boxes reaching past the tile's inner edges (border box minus border). */
  outside: string[];
  /** An element of the tile clipping or scrolling its content (cut off), or an ellipsis. */
  cut: string[];
  /** The closest any text comes to the tile's left/right padding edge (negative = into the padding). */
  padRoom: number;
  /** The value's printed lines. */
  valueLines: string[];
  /** The value's <dd>: computed font size (px), the inline size the fit set ("" = none), title, text, height. */
  font: number;
  inlineFont: string;
  title: string | null;
  raw: string;
  ddH: number;
  /** How far the value's printed text reaches past its <dd> (the tile's content box), px; 0 = inside. */
  valueOver: number;
  /** The value carries data-overflow (too wide even at the floor: the currency on its own line). */
  overflowMark: boolean;
  /** The size the CSS gives the value (the fit's maximum), whether the text fits at it, and at the printed size + 0.5. */
  cssFont: number;
  fitsAtCss: boolean | null;
  fitsAtPlusHalf: boolean | null;
};
type Geo = { vw: number; doc: number; main: number; mainClient: number; mainBox: Box | null; root: Box | null; tiles: TileGeo[] };
type Mode = "headline" | "dashboard" | "summary";

async function measure(page: Page, mode: Mode): Promise<Geo> {
  return page.evaluate((mode) => {
    const nrm = (s: string | null | undefined) => (s ?? "").replace(/[\u00a0\u202f]/g, " ").replace(/\s+/g, " ").trim();
    const r1 = (v: number) => Math.round(v * 10) / 10;
    const r2 = (v: number) => Math.round(v * 100) / 100;
    const boxOf = (el: Element) => {
      const b = el.getBoundingClientRect();
      return { x: r1(b.left), y: r1(b.top), w: r1(b.width), h: r1(b.height) };
    };
    const main = document.querySelector("main");
    let root: Element | null;
    let tiles: Element[];
    if (mode === "headline") {
      root = document.querySelector('[data-testid="analytics-headline"]');
      tiles = root ? Array.from(root.children) : [];
    } else if (mode === "dashboard") {
      root = main;
      tiles = Array.from(document.querySelectorAll("main a")).filter((a) => a.querySelector("dt"));
    } else {
      // A SummaryTile: the 160px-min card around a Stat <dl>, outside any link (DashboardTile is a link), shown.
      tiles = Array.from(document.querySelectorAll("main dl"))
        .filter((dl) => !dl.closest("a") && dl.parentElement && getComputedStyle(dl.parentElement).minWidth === "160px")
        .map((dl) => dl.parentElement!)
        .filter((el) => el.getBoundingClientRect().width > 0);
      root = tiles[0]?.parentElement ?? null;
    }
    const geo = tiles.map((tile) => {
      const tb = tile.getBoundingClientRect();
      const cs = getComputedStyle(tile);
      const px = (v: string) => parseFloat(v) || 0;
      const inner = {
        l: tb.left + px(cs.borderLeftWidth),
        r: tb.right - px(cs.borderRightWidth),
        t: tb.top + px(cs.borderTopWidth),
        b: tb.bottom - px(cs.borderBottomWidth),
      };
      const content = { l: inner.l + px(cs.paddingLeft), r: inner.r - px(cs.paddingRight) };
      const outside: string[] = [];
      let padRoom = Number.POSITIVE_INFINITY;
      const walker = document.createTreeWalker(tile, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const text = nrm(n.textContent);
        if (!text) continue;
        const range = document.createRange();
        range.selectNodeContents(n);
        for (const rc of Array.from(range.getClientRects())) {
          if (rc.width < 0.5) continue;
          if (rc.left < inner.l - 0.5 || rc.right > inner.r + 0.5 || rc.top < inner.t - 0.5 || rc.bottom > inner.b + 0.5) {
            outside.push(
              `"${text}" text [${r1(rc.left)}..${r1(rc.right)} x ${r1(rc.top)}..${r1(rc.bottom)}] past the tile [${r1(inner.l)}..${r1(inner.r)} x ${r1(inner.t)}..${r1(inner.b)}]`,
            );
          }
          padRoom = Math.min(padRoom, rc.left - content.l, content.r - rc.right);
        }
      }
      const cut: string[] = [];
      for (const el of [tile, ...Array.from(tile.querySelectorAll("*"))]) {
        if (!(el instanceof HTMLElement)) continue;
        const s = getComputedStyle(el);
        const clips = s.overflowX !== "visible" || s.overflowY !== "visible";
        if (clips && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)) {
          cut.push(
            `<${el.tagName.toLowerCase()}> overflow ${s.overflowX}/${s.overflowY}: content ${el.scrollWidth}x${el.scrollHeight} > box ${el.clientWidth}x${el.clientHeight}`,
          );
        }
        if (s.textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth + 1) cut.push(`<${el.tagName.toLowerCase()}> ellipsis`);
      }
      const dl = tile.querySelector("dl");
      const kids = dl ? Array.from(dl.children) : [];
      const valueEl = kids[1];
      const valueLines: string[] = [];
      if (valueEl) {
        const tw = document.createTreeWalker(valueEl, NodeFilter.SHOW_TEXT);
        let lastTop: number | null = null;
        let line = "";
        for (let n = tw.nextNode(); n; n = tw.nextNode()) {
          const s = n.textContent ?? "";
          for (let i = 0; i < s.length; i++) {
            if (/\s/.test(s[i])) {
              line += " ";
              continue;
            }
            const rg = document.createRange();
            rg.setStart(n, i);
            rg.setEnd(n, i + 1);
            const rc = rg.getClientRects()[0] ?? rg.getBoundingClientRect();
            const top = Math.round(rc.top);
            if (lastTop !== null && Math.abs(top - lastTop) > 2) {
              valueLines.push(line.trim());
              line = "";
            }
            lastTop = top;
            line += s[i];
          }
        }
        if (line.trim()) valueLines.push(line.trim());
      }
      // The value box: font, title, how far the printed text reaches past it, and (not on the Dashboard) whether the
      // printed size is the largest that fits: the text measured nowrap at the CSS size and at the printed size + 0.5 px,
      // restored before anything renders (the fit's ResizeObserver never sees it).
      let font = 0;
      let inlineFont = "";
      let title: string | null = null;
      let raw = "";
      let ddH = 0;
      let valueOver = 0;
      let overflowMark = false;
      let cssFont = 0;
      let fitsAtCss: boolean | null = null;
      let fitsAtPlusHalf: boolean | null = null;
      if (valueEl instanceof HTMLElement) {
        font = r2(parseFloat(getComputedStyle(valueEl).fontSize));
        inlineFont = valueEl.style.fontSize;
        title = valueEl.getAttribute("title");
        raw = valueEl.textContent ?? "";
        const db = valueEl.getBoundingClientRect();
        ddH = r1(db.height);
        let minL = Number.POSITIVE_INFINITY;
        let maxR = Number.NEGATIVE_INFINITY;
        const tw = document.createTreeWalker(valueEl, NodeFilter.SHOW_TEXT);
        for (let n = tw.nextNode(); n; n = tw.nextNode()) {
          const rg = document.createRange();
          rg.selectNodeContents(n);
          for (const rc of Array.from(rg.getClientRects())) {
            if (rc.width < 0.5) continue;
            minL = Math.min(minL, rc.left);
            maxR = Math.max(maxR, rc.right);
          }
        }
        valueOver = Number.isFinite(minL) ? r1(Math.max(db.left - minL, maxR - db.right, 0)) : 0;
        overflowMark = valueEl.querySelector("[data-overflow]") !== null || valueEl.hasAttribute("data-overflow");
        cssFont = font;
        const span = valueEl.firstElementChild;
        if (mode !== "dashboard" && span instanceof HTMLElement && !overflowMark) {
          const prevFont = valueEl.style.fontSize;
          const prevWs = span.style.whiteSpace;
          span.style.whiteSpace = "nowrap";
          valueEl.style.fontSize = "";
          cssFont = r2(parseFloat(getComputedStyle(valueEl).fontSize));
          const room = valueEl.getBoundingClientRect().width;
          const widthAt = (size: number) => {
            valueEl.style.fontSize = `${size}px`;
            return span.getBoundingClientRect().width;
          };
          fitsAtCss = widthAt(cssFont) <= room + 0.01;
          fitsAtPlusHalf = font < cssFont - 0.05 ? widthAt(Math.min(font + 0.5, cssFont)) <= room + 0.01 : null;
          valueEl.style.fontSize = prevFont;
          span.style.whiteSpace = prevWs;
        }
      }
      return {
        ...boxOf(tile),
        label: nrm(kids[0]?.textContent),
        value: nrm(valueEl?.textContent),
        caption: nrm(kids[2]?.textContent),
        outside,
        cut,
        padRoom: r1(padRoom),
        valueLines,
        font,
        inlineFont,
        title,
        raw,
        ddH,
        valueOver,
        overflowMark,
        cssFont,
        fitsAtCss,
        fitsAtPlusHalf,
      };
    });
    return {
      vw: document.documentElement.clientWidth,
      doc: document.documentElement.scrollWidth,
      main: main?.scrollWidth ?? 0,
      mainClient: main?.clientWidth ?? 0,
      mainBox: main ? boxOf(main) : null,
      root: root ? boxOf(root) : null,
      tiles: geo,
    };
  }, mode);
}

/** Tiles grouped by their top edge: the rows the user sees. */
function rows<T extends Box>(tiles: T[]): T[][] {
  const out: T[][] = [];
  for (const t of [...tiles].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const row = out.find((r) => Math.abs(r[0].y - t.y) <= 1);
    if (row) row.push(t);
    else out.push([t]);
  }
  return out.map((r) => r.sort((a, b) => a.x - b.x));
}

/** n tiles laid out `cols` a row: full rows, equal widths, the row filling the headline's width, left to right in order. */
function expectGrid(g: Geo, n: number, cols: number, what: string) {
  expect(g.tiles.length, `${what}: tiles`).toBe(n);
  const want: number[] = [];
  for (let left = n; left > 0; left -= cols) want.push(Math.min(cols, left));
  const rs = rows(g.tiles);
  expect(
    rs.map((r) => r.length),
    `${what}: tiles per row ${JSON.stringify(rs.map((r) => r.map((t) => `${t.x},${t.y} ${t.w}x${t.h}`)))}`,
  ).toEqual(want);
  const root = g.root!;
  const w0 = g.tiles[0].w;
  for (const t of g.tiles) expect(Math.abs(t.w - w0), `${what}: every tile is as wide as the first (${t.label})`).toBeLessThanOrEqual(0.6);
  for (const r of rs) {
    expect(Math.abs(r[0].x - root.x), `${what}: a row starts at the headline's left edge`).toBeLessThanOrEqual(1);
    if (r.length === cols) {
      const last = r[r.length - 1];
      expect(Math.abs(last.x + last.w - (root.x + root.w)), `${what}: a full row ends at the headline's right edge`).toBeLessThanOrEqual(1);
    }
  }
  // Reading order = DOM order: left to right, then down.
  const flat = rs.flat().map((t) => t.label);
  expect(flat, `${what}: reading order`).toEqual(g.tiles.map((t) => t.label));
}

function sidewaysIssues(g: Geo, what: string): string[] {
  const m = JSON.stringify({ vw: g.vw, doc: g.doc, main: g.main, mainClient: g.mainClient });
  const out: string[] = [];
  if (g.doc > g.vw) out.push(`${what}: the document scrolls sideways ${m}`);
  if (g.main > g.mainClient) out.push(`${what}: <main> scrolls sideways ${m}`);
  return out;
}

function expectNoSidewaysScroll(g: Geo, what: string) {
  expect(sidewaysIssues(g, what), `${what}: no sideways scroll`).toEqual([]);
}

/** The fit's rule for one tile's value (t_c7578b21); [] = it holds. */
function valueIssues(t: TileGeo, what: string): string[] {
  const out: string[] = [];
  const at = `${what}: ${t.label} = ${JSON.stringify(t.valueLines)} at ${t.font}px`;
  // A blank value (a count printed with the input formatter, "" at zero) has no line to check; test 8 records it.
  if (t.raw.trim() === "") return t.title === t.raw ? [] : [`${at}: title ${JSON.stringify(t.title)} is not the (blank) value`];
  if (t.valueLines.length !== 1) out.push(`${at}: ${t.valueLines.length} lines, not one`);
  else if (t.valueLines[0] !== t.value) out.push(`${at}: its one line is not the whole value "${t.value}"`);
  if (t.valueOver > 0.5) out.push(`${at}: runs ${t.valueOver}px past its value box`);
  if (t.font < FLOOR_PX - 0.05) out.push(`${at}: below the ${FLOOR_PX}px floor`);
  if (t.title !== t.raw) out.push(`${at}: title ${JSON.stringify(t.title)} is not the value ${JSON.stringify(t.raw)}`);
  if (t.overflowMark) out.push(`${at}: marked too wide even at the floor`);
  if (Math.abs(t.cssFont - FULL_PX) > 0.05) out.push(`${at}: the value's CSS size is ${t.cssFont}px, not ${FULL_PX}px`);
  if (t.font < t.cssFont - 0.05) {
    if (t.fitsAtCss) out.push(`${at}: shrunk although it fits at ${t.cssFont}px`);
    if (t.fitsAtPlusHalf) out.push(`${at}: shrunk more than it needs (it fits at ${Math.min(t.font + 0.5, t.cssFont)}px)`);
  } else if (t.font > t.cssFont + 0.05) out.push(`${at}: larger than its CSS size ${t.cssFont}px`);
  return out;
}

/** Everything that breaks the rule on these tiles: text past a tile, a tile cutting its text, a value off the rule. */
function tileIssues(g: Geo, what: string): string[] {
  return [
    ...g.tiles.flatMap((t) => t.outside.map((o) => `${what}: ${t.label}: ${o}`)),
    ...g.tiles.flatMap((t) => t.cut.map((o) => `${what}: ${t.label} cuts its text: ${o}`)),
    ...g.tiles.flatMap((t) => valueIssues(t, what)),
  ];
}

/** Nothing of any tile reaches past its edges or is cut off; every value is whole on ONE line inside its tile, >= 12 px,
 * no smaller than it needs, titled with the whole figure. */
function expectTilesContained(g: Geo, what: string) {
  expect(tileIssues(g, what), `${what}: every tile holds its text, every value on one line inside it`).toEqual([]);
}

function annotate(type: string, description: unknown) {
  test.info().annotations.push({ type, description: typeof description === "string" ? description : JSON.stringify(description) });
}

/** The value lines of every tile, compact, for the record. */
const layoutNote = (g: Geo) =>
  g.tiles.map((t) => `${t.label}: ${t.valueLines.join(" / ")} (${t.font}px, h ${t.h}, pad room ${t.padRoom})`).join("; ");

// ---- opening the pages -------------------------------------------------------------------------------------------------

async function newPage(
  browser: Browser,
  opts: { viewport: { width: number; height: number }; lang: Lang; warehouseId?: string },
): Promise<{ ctx: BrowserContext; page: Page; errors: string[] }> {
  const info = test.info();
  const ctx = await browser.newContext({
    baseURL: info.project.use.baseURL,
    storageState: info.project.use.storageState as string,
    viewport: opts.viewport,
  });
  await ctx.addInitScript(
    ([w, l]) => {
      if (w) localStorage.setItem("justmart_warehouse_id", w);
      localStorage.setItem("justmart_lang", l);
      // Errors the window reports without a console line (a ResizeObserver loop is one).
      const errs: string[] = [];
      (window as unknown as { __winErrors: string[] }).__winErrors = errs;
      window.addEventListener("error", (e) => errs.push(String(e.message)));
    },
    [opts.warehouseId ?? "", opts.lang] as const,
  );
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" && !/React Router Future Flag|404 \(Not Found\)/.test(msg.text())) errors.push(msg.text());
  });
  page.on("pageerror", (e) => errors.push(e.message));
  return { ctx, page, errors };
}

/** The console errors, page errors and window error events of this page so far. */
async function allErrors(page: Page, errors: string[]): Promise<string[]> {
  const win = await page.evaluate(() => (window as unknown as { __winErrors?: string[] }).__winErrors ?? []).catch(() => []);
  return [...errors, ...win.map((e) => `window error: ${e}`)];
}

const cashFlowUrl = (shop: Shop, accs: AccKey[] = ["A", "B"]) =>
  `/analytics?${new URLSearchParams({ g: "account", m: CASH_FLOW, r: `${d(-7)}..${d(0)}`, acc: accs.map((k) => shop.acc[k]).join(",") })}`;

/** The 14 Cash flow tiles the big shop must show (label, value, caption), the opening balance first. */
function expectedCashFlow(shop: Shop, lang: Lang, accs: AccKey[] = ["A", "B"]) {
  const fig = cashFlow(shop, d(-7), d(0), accs);
  const words = lang === "en" ? { start: "at the start of", on: "on" } : { start: "pada awal", on: "per" };
  return CF_FIELDS.map((f) => ({
    label: f[lang],
    value: money(fig[f.name], lang),
    caption:
      f.name === "opening_balance"
        ? `${words.start} ${dayLabel(d(-7), lang)}`
        : f.name === "closing_balance"
          ? `${words.on} ${dayLabel(d(0), lang)}`
          : "",
  }));
}

function expectedSales(shop: Shop, lang: Lang) {
  const fig = salesFigures(shop.sales);
  return SALES_FIELDS.map((f) => ({ label: f[lang], value: f.money ? money(fig[f.json], lang) : norm(WHOLE[lang].format(fig[f.json])) }));
}

/** Waits until two reads in a row, 300 ms apart, agree (nothing re-renders or refits any more), then measures. */
async function settled(page: Page, mode: Mode, ready: (g: Geo) => boolean = () => true, what = "the page"): Promise<Geo> {
  let last: Geo | null = null;
  await expect
    .poll(
      async () => {
        const a = await measure(page, mode);
        await page.waitForTimeout(300);
        const b = await measure(page, mode);
        last = b;
        return ready(b) && JSON.stringify(a) === JSON.stringify(b);
      },
      { timeout: 20_000, message: `${what}: loaded and settled` },
    )
    .toBe(true);
  return last!;
}

/** Waits until the headline shows exactly these tiles (the page has loaded and the figures are final), then measures. */
async function loaded(page: Page, want: Array<{ label: string; value: string; caption?: string }>, what: string): Promise<Geo> {
  const pick = (g: Geo) =>
    g.tiles.map((t, i) => (want[i]?.caption === undefined ? { label: t.label, value: t.value } : { label: t.label, value: t.value, caption: t.caption }));
  await expect.poll(async () => pick(await measure(page, "headline")), { timeout: 20_000, message: `${what}: the headline` }).toEqual(want);
  return settled(page, "headline", () => true, what);
}

/** Puts made-up figures into the Cash flow headline: every summary field gets fill(field, index), as text. */
async function injectCashFlow(page: Page, fill: () => ((key: string, i: number) => number) | null) {
  await page.route(/FinanceAnalyticService\/MetricData$/, async (route) => {
    const body = route.request().postDataJSON() as { groupBy?: string };
    const res = await route.fetch({ timeout: 30_000 });
    const f = fill();
    if (body.groupBy !== "GROUP_TYPE_SUMMARY" || !f) return route.fulfill({ response: res });
    const json = (await res.json()) as { metricDatas?: Array<Record<string, Record<string, string>>> };
    const s = json.metricDatas?.[0]?.financeAccountsSummary;
    if (s) CF_FIELDS.forEach((cf, i) => (s[cf.name.replace(/_(\w)/g, (_, c: string) => c.toUpperCase())] = String(f(cf.name, i))));
    return route.fulfill({ response: res, json });
  });
}

// ---- comparing with the previous build ----------------------------------------------------------------------------------

type TileRec = { label: string; x: number; y: number; w: number; h: number; ddH: number; lines: number; raw: string; font: number; past: number; over: number };

/** How much of a tile's text ran past where it may be: past the tile's edges, cut off, or the value past its box. */
const pastOf = (t: TileGeo) => t.outside.length + t.cut.length + (t.valueOver > 0.5 ? 1 : 0);

/** A tile's place (relative to `origin`), size, value lines, text and font, for comparing two builds. */
function recOf(g: Geo, origin: Box): TileRec[] {
  return g.tiles.map((t) => ({
    label: t.label,
    x: Math.round((t.x - origin.x) * 10) / 10,
    y: Math.round((t.y - origin.y) * 10) / 10,
    w: t.w,
    h: t.h,
    ddH: t.ddH,
    lines: t.valueLines.length,
    raw: t.raw,
    font: t.font,
    past: pastOf(t),
    over: t.valueOver,
  }));
}

function captureFile(name: string, data: unknown) {
  if (!CAPTURE) return;
  fs.mkdirSync(CAPTURE, { recursive: true });
  fs.writeFileSync(path.join(CAPTURE, `${name}.json`), JSON.stringify(data, null, 2));
}

function baselineOf<T>(name: string): T | null {
  if (!BASELINE) return null;
  const file = path.join(BASELINE, `${name}.json`);
  expect(fs.existsSync(file), `baseline ${file}`).toBe(true);
  return JSON.parse(fs.readFileSync(file, "utf8")) as T;
}

/** Exact comparison with the baseline build (the Dashboard: not touched by this change). */
function capture(name: string, data: unknown) {
  captureFile(name, data);
  const base = baselineOf<unknown>(name);
  if (base === null) return;
  expect(data, `${name}: the same as the baseline build measured (${BASELINE})`).toEqual(base);
}

type View = { tiles: TileRec[] } & Record<string, unknown>;

/**
 * The same views, tiles, places, sizes, value line counts and text as the baseline build; the font may differ only on a
 * tile whose value ran past where it may (its box, the tile) on the baseline, and that one must now be inside, smaller.
 */
function captureAB(name: string, data: Record<string, View>) {
  captureFile(name, data);
  const base = baselineOf<Record<string, View>>(name);
  if (base === null) return;
  expect(Object.keys(data).sort(), `${name}: the same views as the baseline build`).toEqual(Object.keys(base).sort());
  const diffs: string[] = [];
  const allowed: string[] = [];
  for (const k of Object.keys(base)) {
    const b = base[k];
    const n = data[k];
    for (const f of Object.keys(b)) {
      if (f !== "tiles" && JSON.stringify(b[f]) !== JSON.stringify(n[f])) diffs.push(`${k} ${f}: ${JSON.stringify(b[f])} -> ${JSON.stringify(n[f])}`);
    }
    if (b.tiles.length !== n.tiles.length) {
      diffs.push(`${k}: ${b.tiles.length} tiles -> ${n.tiles.length}`);
      continue;
    }
    b.tiles.forEach((bt, i) => {
      const nt = n.tiles[i];
      for (const f of ["label", "x", "y", "w", "h", "ddH", "lines", "raw"] as const) {
        if (bt[f] !== nt[f]) diffs.push(`${k} ${bt.label} ${f}: ${JSON.stringify(bt[f])} -> ${JSON.stringify(nt[f])}`);
      }
      if (bt.past > 0) {
        if (nt.past === 0 && nt.font < bt.font) {
          allowed.push(`${k} ${bt.label} "${norm(bt.raw)}": ran ${bt.over}px past its value box at ${bt.font}px (past ${bt.past}), now inside at ${nt.font}px`);
        } else diffs.push(`${k} ${bt.label} "${norm(bt.raw)}": ran past on the baseline (${bt.past}), now past ${nt.past} at ${nt.font}px`);
      } else if (bt.font !== nt.font || nt.past !== 0) {
        diffs.push(`${k} ${bt.label} "${norm(bt.raw)}": font ${bt.font} -> ${nt.font}px, past ${bt.past} -> ${nt.past}`);
      }
    });
  }
  annotate(`${name}: differences from the baseline build that the rule allows`, allowed);
  expect(diffs, `${name}: what differs from the baseline build (${BASELINE})`).toEqual([]);
}

// =====================================================================================================================

test.describe("analytics headline: two tiles a row on a phone", () => {
  test.describe.configure({ timeout: 600_000 });

  test("1. Cash flow by account on a 390x844 phone: 14 tiles sit 2 a row (7 rows); the page does not scroll sideways (id + en)", async ({
    browser,
    request,
  }) => {
    const shop = await bigShop(request);
    for (const lang of LANGS) {
      const { ctx, page, errors } = await newPage(browser, { viewport: PHONE, lang, warehouseId: shop.warehouseId });
      try {
        await page.goto(cashFlowUrl(shop));
        await expect(page.getByTestId("analytics-shape")).toBeVisible({ timeout: 20_000 });
        const g = await loaded(page, expectedCashFlow(shop, lang), `Cash flow ${lang}`);
        expectGrid(g, 14, 2, `Cash flow phone ${lang}`);
        expectNoSidewaysScroll(g, `Cash flow phone ${lang}`);
        // Every figure of this shop is a billion rupiah or more: the stress the tiles must hold.
        expect(
          g.tiles.filter((t) => Number(t.value.replace(/\D/g, "")) < 1_000_000_000).map((t) => t.label),
          `${lang}: every tile holds a billion or more`,
        ).toEqual([]);
        annotate(`phone 390 Cash flow ${lang}: headline height`, `${g.root!.h} px (${(g.root!.h / PHONE.height).toFixed(2)} screens), 14 tiles of ${g.tiles[0].w} px`);
        annotate(`phone 390 Cash flow ${lang}: values`, layoutNote(g));
        await page.screenshot({ path: test.info().outputPath(`cash-flow-phone-${lang}.png`) });
        const below = await page.getByTestId("analytics-headline").screenshot({ path: test.info().outputPath(`cash-flow-phone-headline-${lang}.png`) });
        expect(below.length).toBeGreaterThan(0);
        expect(await allErrors(page, errors), "no console errors").toEqual([]);
      } finally {
        await ctx.close();
      }
    }
  });

  test("2. phone (390 and 360): no tile's label, value or caption reaches past its edges (id + en); every value is whole on ONE line inside its tile, >= 12 px, titled with the figure: Rp 1.234.567.890 included, never cut off", async ({
    browser,
    request,
  }) => {
    const shop = await bigShop(request);
    for (const lang of LANGS) {
      const { ctx, page, errors } = await newPage(browser, { viewport: PHONE, lang, warehouseId: shop.warehouseId });
      try {
        // Cash flow: 14 tiles, every one a billion or more, two with captions.
        await page.goto(cashFlowUrl(shop));
        await expect(page.getByTestId("analytics-shape")).toBeVisible({ timeout: 20_000 });
        const g = await loaded(page, expectedCashFlow(shop, lang), `Cash flow ${lang}`);
        expectTilesContained(g, `Cash flow phone 390 ${lang}`);

        // The opening balance is exactly Rp 1.234.567.890 (IDR 1,234,567,890 in English): ONE line, the currency with it.
        const opening = g.tiles[0];
        expect(opening.value).toBe(money(B1, lang));
        expect(opening.caption).not.toBe("");
        expect(opening.valueLines, `${lang}: ${money(B1, lang)} on one line`).toEqual([money(B1, lang)]);
        expect(opening.raw, `${lang}: the value's text is the figure exactly (Intl, no added characters)`).toBe(MONEY[lang].format(B1));
        annotate(`phone 390 ${lang}: values`, layoutNote(g));
        await page
          .getByTestId("analytics-headline")
          .locator(":scope > *")
          .first()
          .screenshot({ path: test.info().outputPath(`opening-tile-${lang}.png`) });

        // The same headline on a 360 px phone (common Android width): it refits, nothing past a tile.
        await page.setViewportSize(PHONE_360);
        await expect.poll(async () => (await measure(page, "headline")).root?.w ?? 0).toBeLessThan(340);
        const g360 = await settled(page, "headline", (x) => x.tiles.length === 14, `Cash flow 360 ${lang}`);
        expectTilesContained(g360, `Cash flow phone 360 ${lang}`);
        expectNoSidewaysScroll(g360, `Cash flow phone 360 ${lang}`);
        annotate(`phone 360 ${lang}: values`, layoutNote(g360));
        await page.screenshot({ path: test.info().outputPath(`cash-flow-phone-360-${lang}.png`) });
        expect(await allErrors(page, errors), "no console errors").toEqual([]);
      } finally {
        await ctx.close();
      }
    }
  });

  test("2b. synthetic figures (page.route) of 10 to 13 digits, each also negative, on all 14 Cash flow tiles at 360x780 and 390x844 (id + en) and 1024x768 (en): every value one line inside its tile, >= 12 px, minus sign with the currency; no sideways scroll", async ({
    browser,
    request,
  }) => {
    const shop = await bigShop(request);
    const probes = [9_999_999_999, 99_999_999_999, 999_999_999_999, 9_999_999_999_999].flatMap((v) => [v, -v]);
    const runs: Array<{ vp: { width: number; height: number }; lang: Lang }> = [
      { vp: PHONE_360, lang: "id" },
      { vp: PHONE_360, lang: "en" },
      { vp: PHONE, lang: "id" },
      { vp: PHONE, lang: "en" },
      { vp: { width: 1024, height: 768 }, lang: "en" },
    ];
    const problems: string[] = [];
    const fonts: Record<string, Record<string, number[]>> = {};
    const widths: Record<string, number> = {};
    for (const { vp, lang } of runs) {
      const where = `${vp.width} ${lang}`;
      const { ctx, page, errors } = await newPage(browser, { viewport: vp, lang, warehouseId: shop.warehouseId });
      try {
        let value = probes[0];
        await injectCashFlow(page, () => () => value);
        fonts[where] = {};
        for (const v of probes) {
          value = v;
          const want = money(v, lang);
          await page.goto(cashFlowUrl(shop));
          await expect(page.getByTestId("analytics-shape")).toBeVisible({ timeout: 20_000 });
          const g = await settled(page, "headline", (x) => x.tiles.length === 14 && x.tiles.every((t) => t.value === want), `${where} ${want}`);
          problems.push(...tileIssues(g, `${where} ${want}`), ...sidewaysIssues(g, `${where} ${want}`));
          for (const t of g.tiles) {
            if (t.raw !== MONEY[lang].format(v)) problems.push(`${where} ${want}: ${t.label}'s text ${JSON.stringify(t.raw)} is not the figure`);
            if (v < 0 && !/^-(Rp|IDR) /.test(t.valueLines[0] ?? "")) problems.push(`${where} ${want}: ${t.label}'s first line ${JSON.stringify(t.valueLines[0])} does not start with the minus sign and the currency`);
          }
          const fs14 = g.tiles.map((t) => t.font);
          if (new Set(fs14).size !== 1) problems.push(`${where} ${want}: the same figure in equal tiles at different sizes ${JSON.stringify(fs14)}`);
          fonts[where][want] = [...new Set(fs14)];
          widths[where] = g.tiles[0].w;
          if (v === -9_999_999_999_999) {
            await page.getByTestId("analytics-headline").screenshot({ path: test.info().outputPath(`synthetic-13-negative-${vp.width}-${lang}.png`) });
          }
        }
        problems.push(...(await allErrors(page, errors)).map((e) => `${where}: console error ${e}`));
      } finally {
        await ctx.close();
      }
    }
    annotate("value font (px) per figure", fonts);
    annotate("tile width (px)", widths);
    expect(problems, "every synthetic figure fits its tile on one line").toEqual([]);
  });

  test("2c. phone: a negative figure of a billion or more (an account below zero) keeps its minus sign with the number; nothing past the tile's edges (id + en)", async ({
    browser,
    request,
  }) => {
    const shop = await bigShop(request);
    for (const lang of LANGS) {
      const { ctx, page, errors } = await newPage(browser, { viewport: PHONE, lang, warehouseId: shop.warehouseId });
      try {
        await page.goto(cashFlowUrl(shop, ["C"]));
        await expect(page.getByTestId("analytics-shape")).toBeVisible({ timeout: 20_000 });
        const want = expectedCashFlow(shop, lang, ["C"]);
        expect(want[3].value, "the closing balance is negative").toBe(money(-B1, lang));
        const g = await loaded(page, want, `Cash flow C ${lang}`);
        annotate(`phone 390 ${lang}: ${money(-B1, lang)} prints as`, JSON.stringify(g.tiles[3].valueLines));
        await page
          .getByTestId("analytics-headline")
          .locator(":scope > *")
          .nth(3)
          .screenshot({ path: test.info().outputPath(`closing-negative-tile-${lang}.png`) });
        expect(g.tiles[3].valueLines, `${lang}: the negative closing balance on one line, minus sign first`).toEqual([money(-B1, lang)]);
        expectTilesContained(g, `Cash flow C phone ${lang}`);
        expectGrid(g, 14, 2, `Cash flow C phone ${lang}`);
        expectNoSidewaysScroll(g, `Cash flow C phone ${lang}`);
        expect(await allErrors(page, errors), "no console errors").toEqual([]);
      } finally {
        await ctx.close();
      }
    }
  });

  test("3. the default Sales report on the phone: 6 tiles sit 2 a row (3 rows), nothing overflows (id + en; the big shop and the everyday one)", async ({
    browser,
    request,
  }) => {
    const shop = await bigShop(request);
    for (const lang of LANGS) {
      for (const where of ["big shop", "global setup's warehouse"] as const) {
        const { ctx, page, errors } = await newPage(browser, {
          viewport: PHONE,
          lang,
          warehouseId: where === "big shop" ? shop.warehouseId : undefined,
        });
        try {
          await page.goto("/analytics");
          await expect(page.getByTestId("analytics-shape")).toBeVisible({ timeout: 20_000 });
          await expect.poll(() => Object.fromEntries(new URL(page.url()).searchParams.entries())).toEqual({ g: "daily", m: SALES, r: "30d" });
          let g: Geo;
          if (where === "big shop") {
            g = await loaded(page, expectedSales(shop, lang), `Sales ${lang}`);
          } else {
            await expect(page.getByTestId("analytics-headline").locator("dl")).toHaveCount(6);
            g = await settled(page, "headline", (x) => x.tiles.length === 6 && x.tiles.every((t) => t.value !== "—" && t.value !== ""), `Sales ${lang}`);
            expect(g.tiles.map((t) => t.label)).toEqual(SALES_FIELDS.map((f) => f[lang]));
          }
          expectGrid(g, 6, 2, `Sales phone ${lang} ${where}`);
          expectNoSidewaysScroll(g, `Sales phone ${lang} ${where}`);
          expectTilesContained(g, `Sales phone ${lang} ${where}`);
          annotate(`phone 390 Sales ${lang} (${where})`, `${g.root!.h} px; ${layoutNote(g)}`);
          await page.screenshot({ path: test.info().outputPath(`sales-phone-${lang}-${where.replace(/\W+/g, "-")}.png`) });
          expect(await allErrors(page, errors), "no console errors").toEqual([]);
        } finally {
          await ctx.close();
        }
      }
    }
  });

  test("3b. a figure that fits keeps the full size: the everyday Sales headline (global setup's warehouse) prints every value and count at 20 px, tiles as tall as on the previous build; one value made too wide shrinks alone and its row stays as tall (390, 1024 and 1280; id + en)", async ({
    browser,
  }) => {
    const views = [PHONE, { width: 1024, height: 768 }, { width: 1280, height: 800 }];
    const record: Record<string, View> = {};
    for (const lang of LANGS) {
      for (const vp of views) {
        const where = `${lang}-${vp.width}`;
        const { ctx, page, errors } = await newPage(browser, { viewport: vp, lang });
        try {
          let wide: number | null = null;
          await page.route(/SaleAnalyticService\/MetricData$/, async (route) => {
            const body = route.request().postDataJSON() as { groupBy?: string };
            const res = await route.fetch({ timeout: 30_000 });
            if (body.groupBy !== "GROUP_TYPE_SUMMARY" || wide === null) return route.fulfill({ response: res });
            const json = (await res.json()) as { metricDatas?: Array<Record<string, Record<string, string>>> };
            const s = json.metricDatas?.[0]?.salesSummary;
            if (s) s.revenue = String(wide);
            return route.fulfill({ response: res, json });
          });
          await page.goto("/analytics");
          await expect(page.getByTestId("analytics-shape")).toBeVisible({ timeout: 20_000 });
          await expect(page.getByTestId("analytics-headline").locator("dl")).toHaveCount(6);
          const g = await settled(page, "headline", (x) => x.tiles.length === 6 && x.tiles.every((t) => t.value !== "—" && t.value !== ""), `Sales ${where}`);
          expect(g.tiles.map((t) => t.label)).toEqual(SALES_FIELDS.map((f) => f[lang]));
          annotate(`everyday Sales ${where}`, layoutNote(g));
          expect.soft(tileIssues(g, `everyday Sales ${where}`), `${where}: every value whole on one line inside its tile`).toEqual([]);
          expect.soft(
            g.tiles.filter((t) => t.font !== FULL_PX || t.inlineFont !== "").map((t) => `${t.label} = ${t.value} at ${t.font}px (inline "${t.inlineFont}")`),
            `${where}: every value and count keeps the full ${FULL_PX}px`,
          ).toEqual([]);
          record[where] = { headlineW: g.root!.w, tiles: recOf(g, g.root!) };
          // At 1280 a tile holds even a 13-digit figure at 20 px: the shrink is checked where a tile is narrow.
          if (vp.width === 1280) {
            expect.soft(await allErrors(page, errors), "no console errors").toEqual([]);
            continue;
          }

          // One value too wide for its tile: only that one shrinks; its tile and row stay as tall as before.
          wide = -9_999_999_999_999;
          await page.reload();
          await expect(page.getByTestId("analytics-shape")).toBeVisible({ timeout: 20_000 });
          const want = money(wide, lang);
          const s = await settled(page, "headline", (x) => x.tiles.length === 6 && x.tiles[0].value === want && x.tiles.every((t) => t.value !== "—"), `Sales ${where} wide`);
          const [rev, ...others] = s.tiles;
          annotate(`one wide value, Sales ${where}`, layoutNote(s));
          expect.soft(rev.font, `${where}: ${want} shrinks`).toBeLessThan(FULL_PX);
          expect.soft(tileIssues(s, `Sales ${where} wide`), `${where}: the wide one fits on one line`).toEqual([]);
          expect.soft(others.filter((t) => t.font !== FULL_PX).map((t) => `${t.label} ${t.font}px`), `${where}: the others keep ${FULL_PX}px`).toEqual([]);
          expect.soft(
            s.tiles.map((t) => ({ label: t.label, h: t.h, ddH: t.ddH })),
            `${where}: every tile and value box as tall as without the wide value`,
          ).toEqual(g.tiles.map((t) => ({ label: t.label, h: t.h, ddH: t.ddH })));
          for (const r of rows(s.tiles)) {
            expect.soft(new Set(r.map((t) => t.h)).size, `${where}: tiles of a row are one height ${JSON.stringify(r.map((t) => [t.label, t.h]))}`).toBe(1);
          }
          if (vp === PHONE) await page.getByTestId("analytics-headline").screenshot({ path: test.info().outputPath(`sales-one-wide-${where}.png`) });
          expect.soft(await allErrors(page, errors), "no console errors").toEqual([]);
        } finally {
          await ctx.close();
        }
      }
    }
    captureAB("sales-everyday", record);
  });

  test("4. desktop (1024 wide and up, lg): the headline still shows 4 tiles a row; below lg (480..1023) 2 a row, as it was from sm; tiles as before, every value inside (id + en)", async ({
    browser,
    request,
  }) => {
    const shop = await bigShop(request);
    const widths = [
      { width: 1440, height: 900 },
      { width: 1280, height: 800 },
      { width: 1024, height: 768 },
      { width: 1023, height: 768 },
      { width: 768, height: 1024 },
      { width: 480, height: 900 },
    ];
    const record: Record<string, View> = {};
    for (const lang of LANGS) {
      const { ctx, page, errors } = await newPage(browser, { viewport: widths[0], lang, warehouseId: shop.warehouseId });
      try {
        for (const vp of widths) {
          await page.setViewportSize(vp);
          const cols = vp.width >= 1024 ? 4 : 2;
          await page.goto(cashFlowUrl(shop));
          await expect(page.getByTestId("analytics-shape")).toBeVisible({ timeout: 20_000 });
          const cf = await loaded(page, expectedCashFlow(shop, lang), `Cash flow ${lang} ${vp.width}`);
          expectGrid(cf, 14, cols, `Cash flow ${vp.width} ${lang}`);
          expectNoSidewaysScroll(cf, `Cash flow ${vp.width} ${lang}`);

          await page.goto("/analytics");
          await expect(page.getByTestId("analytics-shape")).toBeVisible({ timeout: 20_000 });
          const sa = await loaded(page, expectedSales(shop, lang), `Sales ${lang} ${vp.width}`);
          expectGrid(sa, 6, cols, `Sales ${vp.width} ${lang}`);
          expectNoSidewaysScroll(sa, `Sales ${vp.width} ${lang}`);
          // The fit's rule holds at every width (soft: the baseline build's run records what it measured regardless).
          for (const [name, g] of [["Cash flow", cf], ["Sales", sa]] as const) {
            expect.soft(tileIssues(g, `${name} ${vp.width} ${lang}`), `${name} ${vp.width} ${lang}: every value inside its tile`).toEqual([]);
            annotate(`${name} ${vp.width} ${lang}`, layoutNote(g));
          }
          if (vp.width === 1280) await page.screenshot({ path: test.info().outputPath(`sales-desktop-${lang}.png`) });
          record[`${lang}-${vp.width} cashFlow`] = { headlineW: cf.root!.w, tiles: recOf(cf, cf.root!) };
          record[`${lang}-${vp.width} sales`] = { headlineW: sa.root!.w, tiles: recOf(sa, sa.root!) };
        }
        expect.soft(await allErrors(page, errors), "no console errors").toEqual([]);
      } finally {
        await ctx.close();
      }
    }
    // Compared with the previous build (same database): same places, sizes and value lines at every width; the font
    // differs only where the value ran past its box there.
    captureAB("desktop-headline", record);
  });

  test("4b. the Cash flow headline is under one phone screen at 390x844 and 360x780 (id + en), the big shop's figures and all-negative 13-digit ones alike", async ({
    browser,
    request,
  }) => {
    const shop = await bigShop(request);
    const heights: Record<string, string> = {};
    const problems: string[] = [];
    for (const vp of [PHONE, PHONE_360]) {
      for (const lang of LANGS) {
        const where = `${vp.width}x${vp.height} ${lang}`;
        const { ctx, page, errors } = await newPage(browser, { viewport: vp, lang, warehouseId: shop.warehouseId });
        try {
          let inject = false;
          await injectCashFlow(page, () => (inject ? () => -9_999_999_999_999 : null));
          await page.goto(cashFlowUrl(shop));
          await expect(page.getByTestId("analytics-shape")).toBeVisible({ timeout: 20_000 });
          const real = await loaded(page, expectedCashFlow(shop, lang), `Cash flow ${where}`);
          inject = true;
          await page.reload();
          await expect(page.getByTestId("analytics-shape")).toBeVisible({ timeout: 20_000 });
          const want = money(-9_999_999_999_999, lang);
          const neg = await settled(page, "headline", (x) => x.tiles.length === 14 && x.tiles.every((t) => t.value === want), `${where} negative`);
          for (const [name, g] of [["the big shop", real], ["all -9.999.999.999.999", neg]] as const) {
            heights[`${where} ${name}`] = `${g.root!.h} px (${(g.root!.h / vp.height).toFixed(2)} screens)`;
            if (!(g.root!.h < vp.height)) problems.push(`${where} ${name}: the headline is ${g.root!.h} px, a ${vp.height} px screen or more`);
            problems.push(...tileIssues(g, `${where} ${name}`), ...sidewaysIssues(g, `${where} ${name}`));
          }
          problems.push(...(await allErrors(page, errors)).map((e) => `${where}: ${e}`));
        } finally {
          await ctx.close();
        }
      }
    }
    annotate("Cash flow headline height", heights);
    expect(problems).toEqual([]);
  });

  test("5. the Dashboard on a phone (its tiles are not the analytics headline): laid out as on the previous green, no sideways scroll (id + en)", async ({
    browser,
  }) => {
    const record: Record<string, unknown> = {};
    for (const lang of LANGS) {
      const { ctx, page, errors } = await newPage(browser, { viewport: PHONE, lang });
      try {
        await page.goto("/");
        await expect(page.locator("main a:has(dt)").first()).toBeVisible();
        // Wait until every tile has its figure and two reads agree.
        await expect
          .poll(
            async () => {
              const a = await measure(page, "dashboard");
              await page.waitForTimeout(400);
              const b = await measure(page, "dashboard");
              return a.tiles.length > 0 && a.tiles.every((t) => t.value && t.value !== "—") && JSON.stringify(a) === JSON.stringify(b);
            },
            { timeout: 20_000 },
          )
          .toBe(true);
        const g = await measure(page, "dashboard");
        expectNoSidewaysScroll(g, `Dashboard phone ${lang}`);
        const rs = rows(g.tiles);
        annotate(`Dashboard phone ${lang}`, {
          tilesPerRow: rs.map((r) => r.length),
          tiles: g.tiles.map((t) => `${t.label} = ${t.value} @${t.x},${t.y} ${t.w}x${t.h} ${t.font}px`),
          outside: g.tiles.flatMap((t) => t.outside),
          cut: g.tiles.flatMap((t) => t.cut),
        });
        await page.screenshot({ path: test.info().outputPath(`dashboard-phone-${lang}.png`) });
        record[lang] = {
          tilesPerRow: rs.map((r) => r.length),
          main: { w: g.mainClient, scroll: g.main },
          // The layout, not the figures: "Low stock" counts every product, and other specs (or this one) add some.
          tiles: g.tiles.map((t) => ({ label: t.label, x: t.x, y: t.y, w: t.w, h: t.h, lines: t.valueLines.length, font: t.font })),
        };
        expect(await allErrors(page, errors), "no console errors").toEqual([]);
      } finally {
        await ctx.close();
      }
    }
    capture("dashboard-phone", record);
  });

  test("7. resize and rotate: wide figures refit to the new width (390 -> 844x390 landscape -> 390; 1440 -> 1024), stay one line inside their tiles, no console error, no ResizeObserver loop (id + en)", async ({
    browser,
    request,
  }) => {
    const shop = await bigShop(request);
    const steps = [
      { vp: PHONE, name: "phone" },
      { vp: { width: 844, height: 390 }, name: "landscape" },
      { vp: PHONE, name: "phone again" },
      { vp: { width: 1440, height: 900 }, name: "desktop 1440" },
      { vp: { width: 1024, height: 768 }, name: "desktop 1024" },
    ];
    const problems: string[] = [];
    const record: Record<string, unknown> = {};
    for (const lang of LANGS) {
      const { ctx, page, errors } = await newPage(browser, { viewport: PHONE, lang, warehouseId: shop.warehouseId });
      try {
        // Every other tile negative: -Rp 99.999.999.999 beside Rp 99.999.999.999.
        await injectCashFlow(page, () => (_k, i) => (i % 2 ? -99_999_999_999 : 99_999_999_999));
        await page.goto(cashFlowUrl(shop));
        await expect(page.getByTestId("analytics-shape")).toBeVisible({ timeout: 20_000 });
        const wants = CF_FIELDS.map((_f, i) => money(i % 2 ? -99_999_999_999 : 99_999_999_999, lang));
        const fontsOf = (g: Geo) => g.tiles.map((t) => t.font);
        const seen: Record<string, number[]> = {};
        let prev: number[] | null = null;
        for (const { vp, name } of steps) {
          const where = `${lang} ${name} ${vp.width}x${vp.height}`;
          await page.setViewportSize(vp);
          // No reload: the same page refits. Wait for the new width to take, then for two equal reads.
          const before = prev;
          const g = await settled(
            page,
            "headline",
            (x) =>
              x.tiles.length === 14 &&
              x.tiles.every((t, i) => t.value === wants[i]) &&
              (before === null || name === "phone again" || JSON.stringify(fontsOf(x)) !== JSON.stringify(before)),
            where,
          );
          seen[name] = fontsOf(g);
          problems.push(...tileIssues(g, where), ...sidewaysIssues(g, where));
          if (name === "phone again" && JSON.stringify(seen[name]) !== JSON.stringify(seen.phone)) {
            problems.push(`${where}: back on the phone the fonts ${JSON.stringify(seen[name])} are not the phone's ${JSON.stringify(seen.phone)}`);
          }
          if (name === "landscape" && !seen.landscape.every((f, i) => f > seen.phone[i])) problems.push(`${where}: wider tiles, but the font did not grow ${JSON.stringify(seen)}`);
          if (name === "desktop 1024" && !seen["desktop 1024"].every((f, i) => f < seen["desktop 1440"][i])) problems.push(`${where}: narrower tiles, but the font did not shrink ${JSON.stringify(seen)}`);
          record[where] = { tileW: g.tiles[0].w, fonts: [...new Set(fontsOf(g))] };
          prev = fontsOf(g);
        }
        // Resizing again and again, quickly: still no ResizeObserver loop.
        for (let i = 0; i < 6; i++) await page.setViewportSize(i % 2 ? PHONE : { width: 844, height: 390 });
        await settled(page, "headline", (x) => x.tiles.length === 14, `${lang} quick resizes`);
        await page.waitForTimeout(500);
        problems.push(...(await allErrors(page, errors)).map((e) => `${lang}: ${e}`));
      } finally {
        await ctx.close();
      }
    }
    annotate("refit per step (tile width, fonts)", record);
    expect(problems).toEqual([]);
  });

  test("8. SummaryTile's other pages with everyday figures, desktop 1280 and phone 390 (id + en): every value one line inside its tile at the full size when it fits; laid out as on the previous build; Restock summary 2 a row on a phone", async ({
    browser,
  }) => {
    const PAGES = [
      { path: "/products", ready: /./ },
      { path: "/orders", ready: /./ },
      { path: "/purchasing", ready: /./ },
      { path: "/inventory/suppliers", ready: /./ },
      { path: "/finance/accounts", ready: /./ },
      { path: "/inventory/manufacturers", ready: /./ },
      { path: "/inventory/stocktake", ready: /./ },
    ];
    const record: Record<string, View> = {};
    const problems: string[] = [];
    for (const lang of LANGS) {
      for (const vp of [{ width: 1280, height: 800 }, PHONE]) {
        const { ctx, page, errors } = await newPage(browser, { viewport: vp, lang });
        try {
          for (const p of PAGES) {
            const where = `${lang}-${vp.width} ${p.path}`;
            await page.goto(p.path);
            await page.waitForLoadState("networkidle");
            const g = await settled(page, "summary", () => true, where);
            const hidden = p.path === "/products" && vp === PHONE;
            if (hidden) {
              if (g.tiles.length !== 0) problems.push(`${where}: the summary tiles are shown on a phone (${g.tiles.length})`);
            } else if (g.tiles.length === 0) problems.push(`${where}: no summary tile found`);
            problems.push(...tileIssues(g, where));
            // A page scrolling sideways is recorded (and compared with the baseline build), not blamed on the tiles here:
            // the tiles' own containment is asserted above.
            const sideways = sidewaysIssues(g, where);
            if (sideways.length) annotate(`info, ${where}: scrolls sideways`, sideways);
            const blanks = g.tiles.filter((t) => t.raw.trim() === "").map((t) => t.label);
            if (blanks.length) annotate(`info, ${where}: blank values (zero printed as "")`, blanks);
            if (EXPECT_FULL) {
              problems.push(...g.tiles.filter((t) => t.font !== FULL_PX).map((t) => `${where}: ${t.label} = ${t.value} at ${t.font}px, not ${FULL_PX}px`));
            }
            if (p.path === "/purchasing" && vp === PHONE) {
              const perRow = rows(g.tiles).map((r) => r.length);
              if (JSON.stringify(perRow) !== "[2,2]") problems.push(`${where}: Restock summary tiles per row ${JSON.stringify(perRow)}, not [2,2]`);
            }
            annotate(where, layoutNote(g));
            record[where] = {
              perRow: rows(g.tiles).map((r) => r.length),
              sideways: { doc: g.doc - g.vw, main: g.main - g.mainClient },
              tiles: recOf(g, g.mainBox!),
            };
            if (vp === PHONE && !hidden) await page.screenshot({ path: test.info().outputPath(`page-${lang}-${p.path.replace(/\W+/g, "-")}.png`) });
          }
          problems.push(...(await allErrors(page, errors)).map((e) => `${lang}-${vp.width}: ${e}`));
        } finally {
          await ctx.close();
        }
      }
    }
    expect.soft(problems).toEqual([]);
    captureAB("summary-pages", record);
  });

  test("8b. Keuangan accounts with billion-rupiah balances (the big shop's, then 13 digits put in) on a phone, 2 a row and 4 a row: every balance one line inside its tile (id + en)", async ({
    browser,
    request,
  }) => {
    await bigShop(request);
    const problems: string[] = [];
    for (const lang of LANGS) {
      for (const vp of [PHONE, { width: 480, height: 900 }, { width: 1024, height: 768 }]) {
        const where = `${lang}-${vp.width}`;
        const { ctx, page, errors } = await newPage(browser, { viewport: vp, lang });
        try {
          let inject = false;
          await page.route(/FinanceService\/GetAccountsSummary$/, async (route) => {
            const res = await route.fetch({ timeout: 30_000 });
            if (!inject) return route.fulfill({ response: res });
            const json = (await res.json()) as Record<string, string>;
            json.totalBalance = String(-9_999_999_999_999);
            json.cashBalance = String(9_999_999_999_999);
            json.bankBalance = String(-999_999_999_999);
            json.ewalletBalance = String(99_999_999_999);
            return route.fulfill({ response: res, json });
          });
          await page.goto("/finance/accounts");
          await page.waitForLoadState("networkidle");
          const real = await settled(page, "summary", (x) => x.tiles.length === 6, `${where} accounts`);
          if (Number(real.tiles[0].value.replace(/\D/g, "")) < 1_000_000_000) problems.push(`${where}: the total balance ${real.tiles[0].value} is under a billion`);
          problems.push(...tileIssues(real, `${where} real`), ...sidewaysIssues(real, `${where} real`));
          annotate(`${where} real`, layoutNote(real));
          inject = true;
          await page.reload();
          await page.waitForLoadState("networkidle");
          const want = money(-9_999_999_999_999, lang);
          const big = await settled(page, "summary", (x) => x.tiles.length === 6 && x.tiles[0].value === want, `${where} 13 digits`);
          problems.push(...tileIssues(big, `${where} 13 digits`), ...sidewaysIssues(big, `${where} 13 digits`));
          annotate(`${where} 13 digits`, layoutNote(big));
          if (vp === PHONE) await page.screenshot({ path: test.info().outputPath(`accounts-13-digits-${lang}.png`) });
          problems.push(...(await allErrors(page, errors)).map((e) => `${where}: ${e}`));
        } finally {
          await ctx.close();
        }
      }
    }
    expect(problems).toEqual([]);
  });
});
