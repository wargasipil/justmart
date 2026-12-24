import { chakra, Stack } from "@chakra-ui/react";
import { AppShell, DetailPage, SanSkeleton } from "@wargasipil/san-ui-kit";
import { useMemo, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams, useSearchParams } from "react-router";

import type { Supplier } from "@gen/inventory_iface/v1/supplier_pb";

import { QueryArea } from "../../app/QueryArea";
import { statusBadge } from "./columns";
import { headerActions, tabsOf, warningsOf } from "./detail";
import { dueOf, initialsOf, useLang } from "./format";
import { BillsPanel, OrdersPanel } from "./parts/OrderPanels";
import { AgreementsPanel, PricesPanel } from "./parts/PricePanels";
import { CreditPanel } from "../supplierReturns/parts/CreditPanel";
import { useSupplierCredit } from "../supplierReturns/queries";
import { SummaryPanel } from "./parts/SummaryPanel";
import {
  useBalances,
  useProductRefs,
  useSupplier,
  useSupplierAgreements,
  useSupplierBills,
  useSupplierOrders,
  useSupplierRestocks,
} from "./queries";
import { useSupplierActions } from "./useSupplierActions";
import { DOCUMENT_WIDTH } from "../../app/pageWidth";

const LIST = "/inventory/suppliers";

// SupplierDetailPage is one supplier (/inventory/suppliers/:id): the header
// (initials, name and status, code, New PO, Pay, "..."), the warnings of
// bills past due or due soon on every tab, and the rail tabs: Summary, then
// Purchasing with the POs, the bills, the products with their last prices and
// the agreed prices. The tab is in the address (?tab=bills).
export default function SupplierDetailPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const supQ = useSupplier(id);
  const back = () => navigate(LIST);
  return (
    <AppShell.Page width={DOCUMENT_WIDTH} back={{ href: LIST, onClick: back }}>
      <QueryArea
        query={supQ}
        skeleton={
          <Stack gap="4">
            <SanSkeleton shape="line" w="40%" h="8" />
            <SanSkeleton shape="block" h="48" />
          </Stack>
        }
      >
        {(s) => <SupplierView s={s} />}
      </QueryArea>
    </AppShell.Page>
  );
}

function SupplierView({ s }: { s: Supplier }) {
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") ?? "summary";
  const setTab = (value: string) => setParams(value === "summary" ? {} : { tab: value }, { replace: true });
  const { actions, dialogs } = useSupplierActions();

  // Page one of each list: the tab counts, and the panels reuse the cache.
  const billsQ = useSupplierBills(s.id);
  const ordersQ = useSupplierOrders(s.id, 0);
  const restocksQ = useSupplierRestocks(s.id, "", 0);
  const agreementsQ = useSupplierAgreements(s.id, 0);
  const balancesQ = useBalances();
  const creditQ = useSupplierCredit(s.id);
  const newest = restocksQ.data?.rows[0];
  const newestRef = useProductRefs(newest ? [newest.productId] : []);

  const bills = useMemo(() => billsQ.data?.rows ?? [], [billsQ.data]);
  const due = bills.some((b) => ["late", "soon"].includes(dueOf(b.dueAt).state));
  const tabs = tabsOf(t, {
    orders: ordersQ.data?.total,
    bills: bills.length,
    due,
    prices: restocksQ.data?.total,
    agreements: agreementsQ.data?.total,
    returns: creditQ.data?.openReturns,
  });
  const warnings = useMemo(() => warningsOf(t, lang, bills), [t, lang, bills]);

  return (
    <>
      <DetailPage.Root tabs={tabs} value={tab} onValueChange={({ value }) => setTab(value)}>
        <DetailPage.Header
          back={{
            label: t("inventory.suppliers.title"),
            href: LIST,
            onClick: (e: MouseEvent<HTMLAnchorElement>) => {
              e.preventDefault();
              navigate(LIST);
            },
          }}
          media={
            <chakra.span fontWeight="bold" textStyle="lg">
              {initialsOf(s.name)}
            </chakra.span>
          }
          title={s.name}
          status={statusBadge(s, t)}
          subtitle={[s.code, s.phone].filter(Boolean).join(" · ")}
          actions={headerActions(t, s, bills.length > 0, {
            pay: () => actions.pay(s),
            newPo: () => navigate(`/purchasing/new?supplier=${s.id}`),
            edit: () => actions.edit(s),
            archive: () => actions.archive(s),
            restore: () => actions.restore(s),
          })}
        />
        <DetailPage.Warnings items={warnings} />
        <DetailPage.Tabs>
          <SummaryPanel
            s={s}
            bills={bills}
            balance={balancesQ.data?.get(s.id)}
            loading={billsQ.isPending || restocksQ.isPending || balancesQ.isPending}
            lastRestock={newest ? { row: newest, product: newestRef.data?.get(newest.productId)?.name } : undefined}
          />
          <OrdersPanel s={s} />
          <BillsPanel s={s} onPay={(poId) => actions.pay(s, poId)} />
          <CreditPanel s={s} />
          <PricesPanel s={s} />
          <AgreementsPanel s={s} />
        </DetailPage.Tabs>
      </DetailPage.Root>
      {dialogs}
    </>
  );
}
