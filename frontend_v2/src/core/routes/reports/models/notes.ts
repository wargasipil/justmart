// The CaLK (Catatan atas Laporan Keuangan) note numbers. Notes 1 (Umum) and 2
// (Ikhtisar kebijakan akuntansi) are text; every other note explains one
// statement line and adds up to it. The numbers are fixed (a note with
// nothing in it says so), so a statement line and its note always agree.
export const NOTE = {
  general: 1,
  policies: 2,
  cash: 3,
  receivables: 4,
  inventory: 5,
  advances: 6,
  fixedAssets: 7,
  payables: 8,
  taxPayable: 9,
  capital: 10,
  revenue: 11,
  cogs: 12,
  opex: 13,
  incomeTax: 14,
  // Added with supplier returns (card RT1): numbered after the original 14 so
  // the notes of statements printed before keep their numbers.
  supplierReceivables: 15,
} as const;

// The statement rows each note explains (row ids of the balance sheet and
// profit & loss models; "cash:<account>" lines belong to note 3, "exp:<id>"
// lines to note 13).
const ROWS: Record<string, number> = {
  cash: NOTE.cash,
  cashOutside: NOTE.cash,
  receivables: NOTE.receivables,
  inventory: NOTE.inventory,
  supplierAdvances: NOTE.advances,
  fixedCost: NOTE.fixedAssets,
  accumulated: NOTE.fixedAssets,
  payables: NOTE.payables,
  taxPayable: NOTE.taxPayable,
  capital: NOTE.capital,
  drawings: NOTE.capital,
  goodsSales: NOTE.revenue,
  serviceFees: NOTE.revenue,
  serviceCharges: NOTE.revenue,
  salesReturns: NOTE.revenue,
  cogs: NOTE.cogs,
  transferFees: NOTE.opex,
  inventoryLoss: NOTE.opex,
  depreciation: NOTE.opex,
  returnLosses: NOTE.opex,
  incomeTax: NOTE.incomeTax,
  supplierReceivables: NOTE.supplierReceivables,
  returnsInTransit: NOTE.supplierReceivables,
  supplierCredit: NOTE.supplierReceivables,
};

// noteOfRow is the CaLK note a statement line opens (undefined = none).
export function noteOfRow(id: string): number | undefined {
  if (id.startsWith("cash:")) return NOTE.cash;
  if (id.startsWith("exp:")) return NOTE.opex;
  return ROWS[id];
}

// noteAnchor is the CaLK page's anchor of a note ("note-3").
export const noteAnchor = (n: number) => `note-${n}`;
