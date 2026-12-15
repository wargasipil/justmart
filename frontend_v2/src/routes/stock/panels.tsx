import { Button } from "@chakra-ui/react";
import { DetailPage } from "@wargasipil/san-ui-kit";
import { ClipboardCheckIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";

import { BatchesView } from "./BatchesView";
import { num, PANEL_PAGE_SIZE, useLang } from "./format";
import { MovementsView } from "./MovementsView";
import { useMyWarehouses } from "./queries";
import { StartDialog, type StartTarget } from "./parts/StartDialog";
import { StocktakesView } from "./StocktakesView";

// The stock lists inside a warehouse's detail page: the same views as the
// pages, scoped to that warehouse (no picker), in a white DetailPage panel
// with the count in its title row and short pages.

export interface WarehousePanelProps {
  // the warehouse whose stock to show (sent as X-Warehouse-Id per call)
  warehouseId: string;
  // the detail page's tab value for this panel (defaults: "batches",
  // "movements", "stocktake") and the warehouse's name for dialogs.
  value?: string;
  warehouseName?: string;
}

function useName(p: WarehousePanelProps) {
  const list = useMyWarehouses(!p.warehouseName).data;
  return p.warehouseName ?? list?.find((w) => w.id === p.warehouseId)?.name ?? "";
}

function panelFrame(value: string, lang: ReturnType<typeof useLang>, actions?: ReactNode) {
  return (total: number | undefined, body: ReactNode) => (
    <DetailPage.Panel value={value} count={total === undefined ? undefined : num(total, lang)} actions={actions}>
      {body}
    </DetailPage.Panel>
  );
}

export function BatchesPanel(p: WarehousePanelProps) {
  const lang = useLang();
  return (
    <BatchesView
      warehouseId={p.warehouseId}
      warehouseName={useName(p)}
      pageSize={PANEL_PAGE_SIZE}
      panel
      frame={panelFrame(p.value ?? "batches", lang)}
    />
  );
}

export function MovementsPanel(p: WarehousePanelProps) {
  const lang = useLang();
  return (
    <MovementsView
      warehouseId={p.warehouseId}
      warehouseName={useName(p)}
      pageSize={PANEL_PAGE_SIZE}
      panel
      startPeriod="all"
      frame={panelFrame(p.value ?? "movements", lang)}
    />
  );
}

export function StocktakePanel(p: WarehousePanelProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const name = useName(p);
  const [starting, setStarting] = useState<StartTarget | null>(null);
  const start = (
    <Button size="sm" variant="outline" onClick={() => setStarting({ warehouseId: p.warehouseId, warehouseName: name })}>
      <ClipboardCheckIcon />
      {t("v2.stock.st.start")}
    </Button>
  );
  return (
    <>
      <StocktakesView
        warehouseId={p.warehouseId}
        warehouseName={name}
        pageSize={PANEL_PAGE_SIZE}
        panel
        frame={panelFrame(p.value ?? "stocktake", lang, start)}
      />
      <StartDialog target={starting} onClose={() => setStarting(null)} />
    </>
  );
}
