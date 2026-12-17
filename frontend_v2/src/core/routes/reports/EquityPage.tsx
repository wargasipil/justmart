import { useMemo } from "react";

import { equityModel } from "./models/equity";
import { flowRange } from "./period";
import { useStatements } from "./queries";
import { StatementPage } from "./StatementPage";
import { useLabels, zipColumns } from "./useLabels";
import { useStatementPeriod } from "./useStatementPeriod";

// EquityPage is the Laporan Perubahan Ekuitas of each period [from, to)
// (GetFinancialStatements' equity), built by equityModel.
export default function EquityPage() {
  const sp = useStatementPeriod(false);
  const labels = useLabels();
  const query = useStatements(sp.periods.map(flowRange));
  const model = useMemo(() => {
    const cols = zipColumns(sp.columns, query.data?.map((r) => r.equity).filter((s) => s !== undefined));
    return cols && equityModel(labels, cols);
  }, [sp.columns, query.data, labels]);
  return <StatementPage page="equity" sp={sp} query={query} model={model} />;
}
