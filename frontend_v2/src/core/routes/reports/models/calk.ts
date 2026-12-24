import { formatMoney, formatMonth, type Lang } from "@wargasipil/san-ui-kit";

import type { GetFinancialStatementsResponse, PartyAmount, StatementSettings } from "@gen/finance_iface/v1/statement_pb";

import { NOTE } from "./notes";
import { amt, type Labels } from "./shared";

// The Catatan atas Laporan Keuangan (CaLK), built from one period's
// GetFinancialStatements answer and the statement settings. Pure: the page
// renders the notes, the PDF prints them, the test checks every numbered
// note adds up to the statement line it explains.
//
//   1 Umum: the owner's own text (settings.calk_general) or a template with
//     the shop's name, address and NPWP;
//   2 Ikhtisar kebijakan akuntansi: SAK EMKM, accrual basis, historical
//     cost, inventory per lot under FEFO, straight-line depreciation, PPh
//     Final UMKM (or "not applied"), revenue recognition;
//   3..14 one note per statement line with its breakdown (see NOTE);
//   15 Piutang pemasok (card RT1): per supplier, the in-transit and credit
//     parts named in its text.
//
// Amounts are as the note reads them: costs and expenses POSITIVE (the note
// explains a cost line), a sales return and accumulated depreciation
// negative (they reduce the line).

export interface CalkRow {
  id: string;
  label: string;
  // sub is a small line under the label (an asset group's count).
  sub?: string;
  values: number[];
}

export interface CalkNote {
  n: number;
  id: keyof typeof NOTE;
  title: string;
  paragraphs: string[];
  // columns: the amount headings when the note has more than one amount
  // (aset tetap); none = one amount column.
  columns?: string[];
  rows: CalkRow[];
  // total is the note's sum (absent on the text notes 1 and 2).
  total?: { label: string; values: number[] };
}

export interface CalkInput {
  statements: GetFinancialStatementsResponse;
  settings: StatementSettings;
  // company is the shop's name; period the period it covers ("Desember 2026").
  company: string;
  period: string;
  lang: Lang;
}

// rateText is a rate in basis points as a percentage: 50 -> "0,5%" (id) /
// "0.5%" (en).
export function rateText(bp: number, lang: Lang): string {
  return `${new Intl.NumberFormat(lang === "id" ? "id-ID" : "en-US", { maximumFractionDigits: 2 }).format(bp / 100)}%`;
}

const sum = (rows: readonly CalkRow[], i = 0) => rows.reduce((s, r) => s + (r.values[i] ?? 0), 0);

// paragraphsOf splits the owner's free text into paragraphs (blank lines or
// single line breaks).
const paragraphsOf = (text: string) =>
  text
    .split(/\r?\n/)
    .map((p) => p.trim())
    .filter(Boolean);

export function calkModel(l: Labels, input: CalkInput): CalkNote[] {
  const { statements: res, settings, lang } = input;
  const income = res.income;
  const bs = res.balance;
  const notes = res.notes;
  const money = (v: bigint | number) => formatMoney(Number(v), lang);
  const t = (key: string, vars?: Record<string, string | number>) => l.text(`calk.${key}`, vars);
  const title = (id: keyof typeof NOTE) => t(`${id}.title`);
  const taxOn = settings.pphFinalEnabled;
  const rate = rateText(settings.pphFinalRateBp, lang);

  // A note that lists parties (customers, warehouses, suppliers).
  const parties = (id: keyof typeof NOTE, list: readonly PartyAmount[], unnamed: string): CalkNote => {
    const rows = list.map((p, i) => ({ id: `${id}:${p.id || i}`, label: p.name.trim() || unnamed, values: [amt(p.amount)] }));
    return {
      n: NOTE[id],
      id,
      title: title(id),
      paragraphs: rows.length ? [t(`${id}.text`)] : [t(`${id}.none`)],
      rows,
      total: { label: t(`${id}.total`), values: [sum(rows)] },
    };
  };

  // ----- 1 Umum -----
  const own = paragraphsOf(settings.calkGeneral);
  const general: CalkNote = {
    n: NOTE.general,
    id: "general",
    title: title("general"),
    paragraphs: own.length
      ? own
      : [
          t("general.template", { name: input.company, period: input.period }),
          ...(settings.address.trim() ? [t("general.address", { address: settings.address.trim() })] : []),
          ...(settings.npwp.trim() ? [t("general.npwp", { npwp: settings.npwp.trim() })] : []),
        ],
    rows: [],
  };

  // ----- 2 Ikhtisar kebijakan akuntansi -----
  const free = Number(settings.pphFinalFreeTurnover);
  const policies: CalkNote = {
    n: NOTE.policies,
    id: "policies",
    title: title("policies"),
    paragraphs: [
      t("policies.basis"),
      t("policies.revenue"),
      t("policies.inventory"),
      t("policies.fixedAssets"),
      taxOn
        ? t("policies.taxOn", { rate }) + (free > 0 ? ` ${t("policies.taxFree", { amount: money(free) })}` : "")
        : t("policies.taxOff"),
      ...(bs && bs.cashOutside !== 0n ? [t("policies.cashOutside")] : []),
    ],
    rows: [],
  };

  // ----- 3 Kas dan setara kas -----
  const cashRows: CalkRow[] = (bs?.cash ?? []).map((a) => ({ id: `cash:${a.accountId}`, label: a.name, values: [amt(a.balance)] }));
  if (bs && bs.cashOutside !== 0n) cashRows.push({ id: "cashOutside", label: t("cash.outside"), values: [amt(bs.cashOutside)] });
  const cash: CalkNote = {
    n: NOTE.cash,
    id: "cash",
    title: title("cash"),
    paragraphs: [t("cash.text"), ...(bs && bs.cashOutside !== 0n ? [t("cash.outsideText")] : [])],
    rows: cashRows,
    total: { label: t("cash.total"), values: [sum(cashRows)] },
  };

  // ----- 7 Aset tetap -----
  const groups = notes?.fixedAssets ?? [];
  const assetRows: CalkRow[] = groups.map((g, i) => ({
    id: `fixed:${g.category || i}`,
    label: g.category.trim() || t("fixedAssets.uncategorised"),
    sub: t("fixedAssets.count", { count: g.count }),
    values: [amt(g.cost), amt(g.accumulatedDepreciation, -1), amt(g.bookValue)],
  }));
  const fixedAssets: CalkNote = {
    n: NOTE.fixedAssets,
    id: "fixedAssets",
    title: title("fixedAssets"),
    paragraphs: assetRows.length ? [t("fixedAssets.text")] : [t("fixedAssets.none")],
    columns: [t("fixedAssets.cost"), t("fixedAssets.accumulated"), t("fixedAssets.bookValue")],
    rows: assetRows,
    total: { label: t("fixedAssets.total"), values: [0, 1, 2].map((i) => sum(assetRows, i)) },
  };

  // ----- 9 Utang pajak -----
  const taxRows: CalkRow[] = (notes?.taxOwed ?? []).map((p) => {
    const [y, m] = p.period.split("-").map(Number);
    return { id: `tax:${p.period}`, label: y && m ? formatMonth(y, m, lang) : p.period, values: [amt(p.outstanding)] };
  });
  const taxPayable: CalkNote = {
    n: NOTE.taxPayable,
    id: "taxPayable",
    title: title("taxPayable"),
    paragraphs: [taxRows.length ? t("taxPayable.text") : taxOn ? t("taxPayable.none") : t("taxPayable.off")],
    rows: taxRows,
    total: { label: t("taxPayable.total"), values: [sum(taxRows)] },
  };

  // ----- 10 Modal -----
  const capitalRows: CalkRow[] = [
    { id: "capital:opening", label: t("capital.opening"), values: [amt(notes?.capitalOpeningBalances ?? 0n)] },
    { id: "capital:in", label: t("capital.in"), values: [amt(notes?.capitalIn ?? 0n)] },
    { id: "capital:goods", label: t("capital.goods"), values: [amt(notes?.capitalGoods ?? 0n)] },
    { id: "capital:assets", label: t("capital.assets"), values: [amt(notes?.capitalAssets ?? 0n)] },
  ];
  const capital: CalkNote = {
    n: NOTE.capital,
    id: "capital",
    title: title("capital"),
    paragraphs: [t("capital.text")],
    rows: capitalRows,
    total: { label: t("capital.total"), values: [sum(capitalRows)] },
  };

  // ----- 11 Pendapatan -----
  const revenueRows: CalkRow[] = [
    { id: "goodsSales", label: l.text("pl.goodsSales"), values: [amt(income?.goodsSales ?? 0n)] },
    ...(income && income.serviceFees !== 0n ? [{ id: "serviceFees", label: l.text("pl.serviceFees"), values: [amt(income.serviceFees)] }] : []),
    ...(income && income.serviceCharges !== 0n ? [{ id: "serviceCharges", label: l.text("pl.serviceCharges"), values: [amt(income.serviceCharges)] }] : []),
    { id: "salesReturns", label: l.text("pl.salesReturns"), values: [amt(income?.salesReturns ?? 0n, -1)] },
  ];
  const revenue: CalkNote = {
    n: NOTE.revenue,
    id: "revenue",
    title: title("revenue"),
    paragraphs: [t("revenue.text")],
    rows: revenueRows,
    total: { label: t("revenue.total"), values: [sum(revenueRows)] },
  };

  // ----- 12 Beban pokok penjualan -----
  const cogsRows: CalkRow[] = [{ id: "cogs", label: t("cogs.line"), values: [amt(income?.cogs ?? 0n)] }];
  const cogs: CalkNote = {
    n: NOTE.cogs,
    id: "cogs",
    title: title("cogs"),
    paragraphs: [t("cogs.text")],
    rows: cogsRows,
    total: { label: t("cogs.total"), values: [sum(cogsRows)] },
  };

  // ----- 13 Beban usaha -----
  const opexRows: CalkRow[] = [
    ...(income?.expenses ?? []).map((e, i) => ({ id: `exp:${e.categoryId || i}`, label: e.name, values: [amt(e.amount)] })),
    { id: "transferFees", label: l.text("pl.transferFees"), values: [amt(income?.transferFees ?? 0n)] },
    { id: "inventoryLoss", label: l.text("pl.inventoryLoss"), values: [amt(income?.inventoryLoss ?? 0n)] },
    { id: "depreciation", label: l.text("pl.depreciation"), values: [amt(income?.depreciation ?? 0n)] },
    ...(income && income.returnLosses !== 0n ? [{ id: "returnLosses", label: l.text("pl.returnLosses"), values: [amt(income.returnLosses)] }] : []),
  ];
  const opex: CalkNote = {
    n: NOTE.opex,
    id: "opex",
    title: title("opex"),
    paragraphs: [t("opex.text")],
    rows: opexRows,
    total: { label: t("opex.total"), values: [sum(opexRows)] },
  };

  // ----- 14 Beban pajak penghasilan -----
  // A period accrued before the tax was switched off still shows its line.
  const taxRows14: CalkRow[] = taxOn || (income && income.incomeTax !== 0n) ? [{ id: "incomeTax", label: t("incomeTax.line", { rate }), values: [amt(income?.incomeTax ?? 0n)] }] : [];
  const incomeTax: CalkNote = {
    n: NOTE.incomeTax,
    id: "incomeTax",
    title: title("incomeTax"),
    paragraphs: [taxOn ? t("incomeTax.text", { rate }) : t("incomeTax.off")],
    rows: taxRows14,
    total: { label: t("incomeTax.total"), values: [sum(taxRows14)] },
  };

  const unnamed = t("unnamed");

  // ----- 15 Piutang pemasok -----
  const supplierReceivables = parties("supplierReceivables", notes?.supplierReceivablesBySupplier ?? [], unnamed);
  if (bs && bs.supplierReceivables !== 0n) {
    supplierReceivables.paragraphs.push(t("supplierReceivables.parts", { transit: money(bs.returnsInTransit), credit: money(bs.supplierCredit) }));
  }

  return [
    general,
    policies,
    cash,
    parties("receivables", notes?.receivablesByCustomer ?? [], unnamed),
    parties("inventory", notes?.inventoryByWarehouse ?? [], unnamed),
    parties("advances", notes?.advancesBySupplier ?? [], unnamed),
    fixedAssets,
    parties("payables", notes?.payablesBySupplier ?? [], unnamed),
    taxPayable,
    capital,
    revenue,
    cogs,
    opex,
    incomeTax,
    supplierReceivables,
  ];
}

// noteLine is the statement line a numbered note explains, as the statement
// shows it (for the test and the note's "see" line): the balance sheet's or
// the profit & loss' figure.
export function noteLine(res: GetFinancialStatementsResponse, id: keyof typeof NOTE): number | undefined {
  const bs = res.balance;
  const pl = res.income;
  switch (id) {
    case "cash":
      return bs && amt(bs.totalCash);
    case "receivables":
      return bs && amt(bs.receivables);
    case "inventory":
      return bs && amt(bs.inventory);
    case "advances":
      return bs && amt(bs.supplierAdvances);
    case "fixedAssets":
      return bs && amt(bs.totalFixedAssets);
    case "payables":
      return bs && amt(bs.payables);
    case "taxPayable":
      return bs && amt(bs.taxPayable);
    case "capital":
      return bs && amt(bs.capital);
    case "revenue":
      return pl && amt(pl.netRevenue);
    case "cogs":
      return pl && amt(pl.cogs);
    case "opex":
      return pl && amt(pl.totalOperatingExpenses);
    case "incomeTax":
      return pl && amt(pl.incomeTax);
    case "supplierReceivables":
      return bs && amt(bs.supplierReceivables);
    default:
      return undefined;
  }
}

// noteTotal is the figure of a note's total that matches its statement line
// (the book value for aset tetap).
export const noteTotal = (n: CalkNote) => (n.total ? n.total.values[n.total.values.length - 1] : undefined);
