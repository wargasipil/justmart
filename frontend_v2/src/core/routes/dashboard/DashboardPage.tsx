import { useBreakpointValue } from "@chakra-ui/react";
import { AppShell } from "@wargasipil/san-ui-kit";
import { Fragment } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router";

import { useAuth } from "../../lib/auth";
import { hasRole, MANAGERS, displayName, roleKey } from "../../lib/roles";
import { useActiveWarehouse } from "../../lib/warehouse";
import { usePack } from "../../pack/active";
import { useAppTitle } from "../../queries/settings";
import { useMyWarehouses } from "../stock/queries";
import { CASHIER_PERIODS, type Period, PERIODS, readPeriod } from "./model/dashboard";
import { CashierView } from "./parts/CashierView";
import { OwnerView } from "./parts/OwnerView";

// DashboardPage is Dasbor, one per role (design D8, kit example
// shop-dashboard): the owner and the admin see the shop's health, a cashier
// and an apoteker their own sales. The period lives in the URL (?period=
// today|week|month; a cashier also lastMonth|last90|year), so the old
// "Kinerja saya" link opens this page with a longer period.
export default function DashboardPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const manager = hasRole(user?.role, MANAGERS);
  const period = readPeriod(params.get("period"), manager ? PERIODS : CASHIER_PERIODS);
  const phone = useBreakpointValue({ base: true, md: false }, { ssr: false }) ?? false;
  const shop = useAppTitle();
  const pack = usePack();
  const rx = pack.features.prescriptions;
  const warehouses = useMyWarehouses(!!user).data ?? [];
  const active = useActiveWarehouse();
  const warehouse = (warehouses.find((w) => w.id === active) ?? warehouses.find((w) => w.isDefault) ?? warehouses[0])?.name ?? "";

  const onPeriod = (p: Period) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (p === "today") next.delete("period");
        else next.set("period", p);
        return next;
      },
      { replace: true },
    );

  const name = user ? displayName(user) : "";
  return (
    <AppShell.Page>
      {manager ? (

        <OwnerView name={name} shop={shop} warehouse={warehouse} period={period} onPeriod={onPeriod} phone={phone} pharmacy={rx} />
      ) : (
        <CashierView
          userId={user?.id ?? ""}
          name={name}
          role={t(`dashboard.roles.${roleKey(user?.role)}`)}
          warehouse={warehouse}
          period={period}
          onPeriod={onPeriod}
          phone={phone}
          pharmacy={rx}
        />
      )}
      {/* A pack's own dashboard cards (none for pharmacy / retail today). */}
      {pack.dashboardSections?.map((s) => <Fragment key={s.id}>{s.render()}</Fragment>)}
    </AppShell.Page>
  );
}
