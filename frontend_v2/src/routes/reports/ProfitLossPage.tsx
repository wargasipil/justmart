import { useMemo } from "react";

import { profitLossModel } from "./models/profitLoss";
import { flowRange } from "./period";
import { useStatements } from "./queries";
import { StatementPage } from "./StatementPage";
import { useLabels, zipColumns } from "./useLabels";
import { useStatementPeriod } from "./useStatementPeriod";

// ProfitLossPage is the Laporan Laba Rugi of each period [from, to)
// (GetFinancialStatements' income), built by profitLossModel with the change
// column when compare is on. A line's amount opens its CaLK note.
export default function ProfitLossPage() {
  const sp = useStatementPeriod(false);
  const labels = useLabels();
  const query = useStatements(sp.periods.map(flowRange));
  const model = useMemo(() => {
    const cols = zipColumns(sp.columns, query.data?.map((r) => r.income).filter((s) => s !== undefined));
    return cols && profitLossModel(labels, cols);
  }, [sp.columns, query.data, labels]);
  return <StatementPage page="profitLoss" sp={sp} query={query} model={model} linkNotes />;
}
