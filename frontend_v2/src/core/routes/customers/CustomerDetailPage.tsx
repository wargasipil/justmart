import { chakra, Stack } from "@chakra-ui/react";
import { AppShell, type DetailActions, type DetailTabTree, DetailPage, formatMonth, icons, SanSkeleton } from "@wargasipil/san-ui-kit";
import { ArchiveIcon, FileTextIcon, HandCoinsIcon, LayoutGridIcon } from "lucide-react";
import type { MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams, useSearchParams } from "react-router";

import type { Customer } from "@gen/customer_iface/v1/customer_pb";

import { QueryArea } from "../../app/QueryArea";
import { useAuth } from "../../lib/auth";
import { hasRole, MANAGERS } from "../../lib/roles";
import { usePack } from "../../pack/active";
import { ReceivablesPanel } from "../credit/ReceivablesPanel";
import { useCustomerReceivables } from "../credit/queries";
import { initialsOf, unixDay, useLang } from "../suppliers/format";
import { archivedBadge } from "./columns";
import { PrescriptionsPanel, SummaryPanel } from "./parts/Panels";
import { useActivePrescriptionCount, useCustomer, useCustomerPrescriptions } from "./queries";
import { useCustomerActions } from "./useCustomerActions";
import { DOCUMENT_WIDTH } from "../../app/pageWidth";

const LIST = "/customers";

// CustomerDetailPage is one customer (/customers/:id): the header (initials,
// name, "phone · customer since"), then the rail tabs: Summary, and in a
// pharmacy the History group with the prescriptions. Edit (main) and Archive
// ("...") show for OWNER + PHARMACIST only. The tab is in the address.
export default function CustomerDetailPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const q = useCustomer(id);
  return (
    <AppShell.Page width={DOCUMENT_WIDTH} back={{ href: LIST, onClick: () => navigate(LIST) }}>
      <QueryArea
        query={q}
        skeleton={
          <Stack gap="4">
            <SanSkeleton shape="line" w="40%" h="8" />
            <SanSkeleton shape="block" h="48" />
          </Stack>
        }
      >
        {(c) => <CustomerView c={c} />}
      </QueryArea>
    </AppShell.Page>
  );
}

function CustomerView({ c }: { c: Customer }) {
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const { user } = useAuth();
  const manage = hasRole(user?.role, MANAGERS);
  // The Resep tab and counts: only in a pack that sells on prescription.
  const rx = usePack().features.prescriptions;
  const [params, setParams] = useSearchParams();
  const { actions, dialogs } = useCustomerActions();
  const rxQ = useCustomerPrescriptions(c.id, 0, rx);
  const activeQ = useActivePrescriptionCount(c.id, rx);
  // Piutang: OWNER + PHARMACIST (GetReceivablesSummary is manager-only).
  const recvQ = useCustomerReceivables(c.id, manage);
  const owing = Number(recvQ.data?.saleCount ?? 0n);

  const tabs: DetailTabTree = [
    { value: "summary", label: t("v2.customers.tab.summary"), icon: <LayoutGridIcon /> },
    ...(rx
      ? [
          {
            label: t("v2.customers.tab.history"),
            tabs: [
              {
                value: "prescriptions",
                label: t("prescriptions.title"),
                icon: <FileTextIcon />,
                ...(rxQ.data ? { count: rxQ.data.total } : {}),
              },
            ],
          },
        ]
      : []),
    ...(manage
      ? [
          {
            label: t("v2.credit.tab.group"),
            tabs: [{ value: "receivables", label: t("v2.credit.tab.title"), icon: <HandCoinsIcon />, ...(owing > 0 ? { count: owing } : {}) }],
          },
        ]
      : []),
  ];
  const asked = params.get("tab") ?? "summary";
  const tab = (asked === "prescriptions" && !rx) || (asked === "receivables" && !manage) ? "summary" : asked;
  const setTab = (value: string) => setParams(value === "summary" ? {} : { tab: value }, { replace: true });

  const since = unixDay(c.createdAt);
  const header: DetailActions | undefined = manage
    ? {
        main: { value: "edit", label: t("common.edit"), icon: <icons.edit />, onSelect: () => actions.edit(c) },
        more: c.active
          ? [{ value: "archive", label: t("common.archive"), icon: <ArchiveIcon />, destructive: true, onSelect: () => actions.archive(c) }]
          : [],
      }
    : undefined;

  return (
    <>
      <DetailPage.Root tabs={tabs} value={tab} onValueChange={({ value }) => setTab(value)}>
        <DetailPage.Header
          back={{
            label: t("customers.title"),
            href: LIST,
            onClick: (e: MouseEvent<HTMLAnchorElement>) => {
              e.preventDefault();
              navigate(LIST);
            },
          }}
          media={
            <chakra.span fontWeight="bold" textStyle="lg">
              {initialsOf(c.name)}
            </chakra.span>
          }
          title={c.name}
          status={c.active ? undefined : archivedBadge(t)}
          subtitle={[c.phone, since && t("v2.customers.since", { date: formatMonth(since.year, since.month, lang) })]
            .filter(Boolean)
            .join(" · ")}
          actions={header}
        />
        <DetailPage.Tabs>
          <SummaryPanel
            c={c}
            rx={rx ? { active: activeQ.data, total: rxQ.data?.total, loading: activeQ.isPending || rxQ.isPending } : undefined}
          />
          {rx && <PrescriptionsPanel c={c} />}
          {manage && <ReceivablesPanel c={c} />}
        </DetailPage.Tabs>
      </DetailPage.Root>
      {dialogs}
    </>
  );
}
