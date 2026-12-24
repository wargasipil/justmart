import { AppShell } from "@wargasipil/san-ui-kit";
import { useParams } from "react-router";

import { QueryArea } from "../../app/QueryArea";
import { CountSheet } from "./parts/CountSheet";
import { TableSkeleton } from "./parts/Skeleton";
import { useStocktake } from "./queries";

// CountPage is /inventory/stocktake/:id: one opname's counting sheet
// (read-only once finished or cancelled).
export default function CountPage() {
  const { id = "" } = useParams();
  const q = useStocktake(id);
  return (
    <QueryArea
      query={q}
      skeleton={
        <AppShell.Page width="detail" back="/inventory/stocktake">
          <TableSkeleton rows={8} />
        </AppShell.Page>
      }
    >
      {(data) => <CountSheet session={data.session} lines={data.lines} />}
    </QueryArea>
  );
}
