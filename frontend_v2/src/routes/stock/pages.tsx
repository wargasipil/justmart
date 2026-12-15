import { AppShell, PageHeader } from "@wargasipil/san-ui-kit";
import { ClipboardCheckIcon } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router";

import { BatchesView } from "./BatchesView";
import { PAGE_SIZE } from "./format";
import { MovementsView } from "./MovementsView";
import { StartDialog, type StartTarget } from "./parts/StartDialog";
import { useWarehouseChoice } from "./parts/Toolbar";
import { StocktakesView } from "./StocktakesView";

// The three stock pages under Inventaris (OWNER + PHARMACIST, the router's
// page gate): the title on the grey page, then the list's one white card
// with a warehouse picker in its toolbar. The page's warehouse starts on the
// active one and never changes it.

function Frame({ title, description, actions, body }: { title: string; description: string; actions?: ReactNode; body: ReactNode }) {
  return (
    <AppShell.Page>
      <PageHeader.Root>
        <PageHeader.Title>{title}</PageHeader.Title>
        <PageHeader.Description>{description}</PageHeader.Description>
        {actions && <PageHeader.Actions>{actions}</PageHeader.Actions>}
      </PageHeader.Root>
      {body}
    </AppShell.Page>
  );
}

export function BatchesPage() {
  const { t } = useTranslation();
  const wh = useWarehouseChoice();
  return (
    <BatchesView
      warehouseId={wh.id}
      warehouseName={wh.shown?.name ?? ""}
      picker={wh}
      pageSize={PAGE_SIZE}
      frame={(_, body) => <Frame title={t("v2.stock.bat.title")} description={t("v2.stock.bat.description")} body={body} />}
    />
  );
}

export function MovementsPage() {
  const { t } = useTranslation();
  const wh = useWarehouseChoice();
  return (
    <MovementsView
      // The server lists the warehouse named in the request: send the one
      // the picker shows (the active one until the user picks another).
      warehouseId={wh.id || wh.shown?.id || ""}
      warehouseName={wh.shown?.name ?? ""}
      picker={wh}
      pageSize={PAGE_SIZE}
      frame={(_, body) => <Frame title={t("v2.stock.mov.title")} description={t("v2.stock.mov.description")} body={body} />}
    />
  );
}

// StocktakeListPage honours ?start=<warehouseId> (the warehouse page's
// "Opname"): it opens on that warehouse with Mulai opname ready.
export function StocktakeListPage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const [startIn] = useState(() => params.get("start") ?? "");
  const wh = useWarehouseChoice(startIn);
  const [starting, setStarting] = useState<StartTarget | null>(null);

  useEffect(() => {
    if (!startIn || !wh.shown) return;
    setStarting({ warehouseId: startIn, warehouseName: wh.shown.id === startIn ? wh.shown.name : "" });
    setParams((p) => {
      p.delete("start");
      return p;
    }, { replace: true });
    // once, when the warehouse list has loaded
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startIn, !!wh.shown]);

  const start = () => setStarting({ warehouseId: wh.shown?.id ?? wh.id, warehouseName: wh.shown?.name ?? "" });
  return (
    <>
      <StocktakesView
        warehouseId={wh.id}
        warehouseName={wh.shown?.name ?? ""}
        picker={wh}
        pageSize={PAGE_SIZE}
        frame={(_, body) => (
          <Frame
            title={t("v2.stock.st.title")}
            description={t("v2.stock.st.description")}
            actions={<AppShell.PageActions main={{ value: "start", label: t("v2.stock.st.start"), icon: <ClipboardCheckIcon />, onSelect: start }} />}
            body={body}
          />
        )}
      />
      <StartDialog target={starting} onClose={() => setStarting(null)} />
    </>
  );
}
