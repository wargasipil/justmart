import { useMemo } from "react";

import { cashFlowModel } from "./models/cashFlow";
import { flowRange } from "./period";
import { useStatements } from "./queries";
import { StatementPage } from "./StatementPage";
import { useLabels, zipColumns } from "./useLabels";
import { useStatementPeriod } from "./useStatementPeriod";

// CashFlowPage is the Laporan Arus Kas of each period [from, to)
// (GetFinancialStatements' cash flow, Keuangan's money accounts), built by
// cashFlowModel: operating, investing (fixed assets), financing.
export default function CashFlowPage() {
  const sp = useStatementPeriod(false);
  const labels = useLabels();
  const query = useStatements(sp.periods.map(flowRange));
  const model = useMemo(() => {
    const cols = zipColumns(sp.columns, query.data?.map((r) => r.cashFlow).filter((s) => s !== undefined));
    return cols && cashFlowModel(labels, cols);
  }, [sp.columns, query.data, labels]);
  return <StatementPage page="cashFlow" sp={sp} query={query} model={model} />;
}
