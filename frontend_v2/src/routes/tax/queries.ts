import type { MessageInitShape } from "@bufbuild/protobuf";
import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";

import type { PayTaxRequestSchema } from "@gen/finance_iface/v1/finance_pb";

import { financeClient, statementClient } from "../../lib/clients";
import { reportKeys, useInvalidateReports } from "../reports/queries";

// The Pajak page's server state, under "reports" (the statements carry the
// same tax): ListTaxPeriods for a year (January .. this month), with the
// statement settings and the year's totals.
export function useTaxPeriods(year: number) {
  return useQuery({
    queryKey: reportKeys.tax(year),
    queryFn: () => statementClient.listTaxPeriods({ year }),
    placeholderData: keepPreviousData,
  });
}

// usePayTax (Owner) posts a TAX_PAYMENT entry out of a money account and
// lowers Utang pajak: it refreshes the tax months, every statement and the
// money pages. Silent: the dialog shows a refusal on its field.
export function usePayTax() {
  const invalidate = useInvalidateReports();
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof PayTaxRequestSchema>) => financeClient.payTax(req),
    onSuccess: () => invalidate(),
    meta: { silentError: true },
  });
}
