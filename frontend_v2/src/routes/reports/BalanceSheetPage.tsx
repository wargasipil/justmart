import { useMemo } from "react";

import { balanceSheetModel, hasCashOutside } from "./models/balanceSheet";
import { flowRange } from "./period";
import { useStatements } from "./queries";
import { StatementPage } from "./StatementPage";
import { useLabels, zipColumns } from "./useLabels";
import { useStatementPeriod } from "./useStatementPeriod";

// BalanceSheetPage is the Laporan Posisi Keuangan, as of each period's last
// day (GetFinancialStatements' balance, as of `to`), built by
// balanceSheetModel with the check line. A line's amount opens its CaLK note.
export default function BalanceSheetPage() {
  const sp = useStatementPeriod(true);
  const labels = useLabels();
  const query = useStatements(sp.periods.map(flowRange));
  const cols = useMemo(
    () => zipColumns(sp.columns, query.data?.map((r) => r.balance).filter((b) => b !== undefined)),
    [sp.columns, query.data],
  );
  const model = useMemo(() => cols && balanceSheetModel(labels, cols), [cols, labels]);
  const notes = cols && hasCashOutside(cols) ? ["cashOutside"] : [];
  return <StatementPage page="balanceSheet" asOf sp={sp} query={query} model={model} notes={notes} linkNotes />;
}
