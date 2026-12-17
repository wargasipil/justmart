import type { MessageInitShape } from "@bufbuild/protobuf";
import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { GetFinancialStatementsResponse, StatementSettings, StatementSettingsSchema } from "@gen/finance_iface/v1/statement_pb";

import { financeClient, statementClient } from "../../lib/clients";
import type { FlowRange } from "./period";

// The statements' server state. Every key starts with "reports".
//
// GetFinancialStatements answers every statement of one period at once
// (income, balance as of its end, cash flow, equity, the CaLK breakdowns), so
// there is ONE cached column per range, ["reports", "statements", range],
// shared by Posisi keuangan, Laba rugi, Arus kas, Perubahan ekuitas and the
// CaLK: going from one to another in the menu loads nothing again. A page
// asks for its columns together (this period, then the previous one when
// compare is on) as ONE query, so QueryArea shows one skeleton and one
// error; each column comes from the shared cache (fetchQuery).

export const reportKeys = {
  all: ["reports"] as const,
  statement: (range: FlowRange) => ["reports", "statements", range] as const,
  columns: (ranges: readonly FlowRange[]) => ["reports", "statements", "columns", ranges] as const,
  settings: ["reports", "settings"] as const,
  tax: (year: number) => ["reports", "tax", year] as const,
};

const COLUMN_STALE_MS = 30_000;

// statementsOf is one period [from, to) (shop-local midnights; at most 366
// days, which covers the longest period, a year).
function statementsOf(qc: QueryClient, r: FlowRange): Promise<GetFinancialStatementsResponse> {
  return qc.fetchQuery({
    queryKey: reportKeys.statement(r),
    queryFn: () => statementClient.getFinancialStatements({ fromUnix: BigInt(r.from), toUnix: BigInt(r.to) }),
    staleTime: COLUMN_STALE_MS,
    // the page's combined query reports the failure once
    meta: { silentError: true },
  });
}

// useStatements: every column of a statement page.
export function useStatements(ranges: readonly FlowRange[]) {
  const qc = useQueryClient();
  return useQuery({
    queryKey: reportKeys.columns(ranges),
    queryFn: () => Promise.all(ranges.map((r) => statementsOf(qc, r))),
  });
}

// useStatementSettings: PPh Final, NPWP, address, signer and the CaLK's
// general note (the letterhead and signatures of every PDF).
export function useStatementSettings() {
  return useQuery({
    queryKey: reportKeys.settings,
    queryFn: async () => (await statementClient.getStatementSettings({})).settings,
  });
}

// useInvalidateReports refreshes the statements, the tax months and the money
// pages (a write that touches money changes all of them).
export function useInvalidateReports() {
  const qc = useQueryClient();
  return () => Promise.all([qc.invalidateQueries({ queryKey: reportKeys.all }), qc.invalidateQueries({ queryKey: ["money"] })]);
}

// useSaveStatementSettings (Owner) writes the whole settings: the caller
// merges its change into the settings it read, so one dialog never wipes
// another's fields. The tax settings change the accrued tax, so it refreshes
// every statement and the tax months too.
export function useSaveStatementSettings() {
  const invalidate = useInvalidateReports();
  return useMutation({
    mutationFn: async (settings: MessageInitShape<typeof StatementSettingsSchema> | StatementSettings) =>
      (await statementClient.setStatementSettings({ settings })).settings,
    onSuccess: () => invalidate(),
    meta: { silentError: true },
  });
}

// ----- Tutup buku -----

export const booksKey = ["reports", "books"] as const;

// useBooks: the day the books are closed through ("" = none). Closing or
// reopening refreshes it and every statement (they carry the Final badge),
// and the money pages (a closed period refuses hand postings).
export function useBooks() {
  return useQuery({
    queryKey: booksKey,
    queryFn: async () => (await financeClient.getBooks({})).closedThrough,
  });
}

export function useCloseBooks() {
  const invalidate = useInvalidateReports();
  return useMutation({
    mutationFn: (closedThrough: string) => financeClient.closeBooks({ closedThrough }),
    onSuccess: () => invalidate(),
    meta: { silentError: true },
  });
}

export function useReopenBooks() {
  const invalidate = useInvalidateReports();
  return useMutation({
    mutationFn: (req: { closedThrough: string; reason: string }) => financeClient.reopenBooks(req),
    onSuccess: () => invalidate(),
    meta: { silentError: true },
  });
}
