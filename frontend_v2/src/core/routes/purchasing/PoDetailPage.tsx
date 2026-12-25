import { chakra, Link, Stack } from "@chakra-ui/react";
import { AppShell, type DetailAction, DetailPage, FactList, icons, SanSkeleton, StatusBadge } from "@wargasipil/san-ui-kit";
import { CircleXIcon, ClipboardListIcon, CopyIcon, PackageCheckIcon, PrinterIcon, Undo2Icon, WalletIcon } from "lucide-react";
import type { MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link as RouterLink, useNavigate, useParams } from "react-router";

import type { PurchaseOrder } from "@gen/purchasing_iface/v1/order_pb";

import { QueryArea } from "../../app/QueryArea";
import { DETAILS_TAB, docTabs, HistoryTabPanel, useDocTab, useHistoryCount } from "../history/tabs";
import { canClose } from "./model/close";
import { canCancel, canEdit, canPay, canReturn, nextAction, statusKey, statusTone } from "./model/status";
import { LinesCard, TotalsCard } from "./parts/DocCards";
import { PaymentsCard, ReceiptsCard, ReturnsCard } from "./parts/HistoryCards";
import { actionIcons, runAction } from "./parts/rows";
import { StatusTrack } from "./parts/StatusTrack";
import { usePayments, usePo, useReceipts, useReturns, useSupplierNames, useUserNames } from "./queries";
import { type PoActions, usePoActions } from "./usePoActions";
import { dayText, K, LIST, statusText, unixDay, useLang } from "./words";

// PoDetailPage is one restock order (/purchasing/:id) as a document (kit
// Detail pages rule 2, one page without tabs; the purchases example): the
// five-step track on top, the products on the left, Total & bayar, Info,
// Penerimaan, Retur and Pembayaran on the right; one column on phones with the
// main action in the bottom bar. The solid main button follows the state
// (Kirim -> Terima barang -> Bayar -> none); Bayar sits beside it while
// something is owed; "..." holds Ubah PO (drafts), Retur barang, Cetak PO,
// Duplikat and Batalkan PO (red, it asks first).
export default function PoDetailPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const q = usePo(id);
  const { actions, dialogs } = usePoActions();
  return (
    <AppShell.Page width="detail" back={{ href: LIST, onClick: () => navigate(LIST) }}>
      <QueryArea
        query={q}
        skeleton={
          <Stack gap="4">
            <SanSkeleton shape="line" w="40%" h="8" />
            <SanSkeleton shape="block" h="16" />
            <SanSkeleton shape="block" h="48" />
          </Stack>
        }
      >
        {(o) => <PoView o={o} actions={actions} />}
      </QueryArea>
      {dialogs}
    </AppShell.Page>
  );
}

function PoView({ o, actions }: { o: PurchaseOrder; actions: PoActions }) {
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const receipts = useReceipts(o.id).data ?? [];
  const returns = useReturns(o.id).data ?? [];
  const payments = usePayments(o.id).data ?? [];
  const supplier = useSupplierNames([o.supplierId]).data?.get(o.supplierId);
  const by = useUserNames([o.createdBy]).data?.get(o.createdBy) ?? "—";
  const k = statusKey(o.status);
  const next = nextAction(o);

  const pay: DetailAction = { value: "pay", label: t(`${K}act.pay`), icon: <WalletIcon />, onSelect: () => actions.pay(o) };
  const main: DetailAction | undefined = !next
    ? undefined
    : next === "pay"
      ? pay
      : {
          value: next,
          label: next === "send" ? t(`${K}act.send`) : next === "receive" ? t(`${K}act.receiveGoods`) : t(`${K}act.receiveRest`),
          icon: actionIcons[next],
          onSelect: () => runAction(next, o, actions),
        };
  const others = canPay(o) && next !== "pay" ? [pay] : [];
  const more: DetailAction[] = [
    ...(canEdit(o) ? [{ value: "edit", label: t("purchasing.editPo"), icon: <icons.edit />, onSelect: () => actions.edit(o) }] : []),
    ...(canReturn(o) ? [{ value: "return", label: t(`${K}act.return`), icon: <Undo2Icon />, onSelect: () => actions.returnGoods(o) }] : []),
    { value: "print", label: t(`${K}act.print`), icon: <PrinterIcon />, onSelect: () => window.print() },
    { value: "duplicate", label: t(`${K}act.duplicate`), icon: <CopyIcon />, onSelect: () => actions.duplicate(o) },
    // Tutup PO (card BF2): only a partly received order.
    ...(canClose(o) ? [{ value: "close", label: t(`${K}act.close`), icon: <PackageCheckIcon />, onSelect: () => actions.close(o) }] : []),
    ...(canCancel(o)
      ? [{ value: "cancel", label: t(`${K}act.cancel`), icon: <CircleXIcon />, destructive: true, onSelect: () => actions.cancel(o) }]
      : []),
  ];

  const subtitle = (
    <>
      <Link asChild color="brand.fg">
        <RouterLink to={`/inventory/suppliers/${o.supplierId}?tab=bills`}>{supplier?.name ?? "…"}</RouterLink>
      </Link>
      {t(`${K}subtitleRest`, { date: unixDay(o.createdAt, lang), who: by, warehouse: o.warehouseName || "—" })}
    </>
  );

  const facts = [
    { id: "warehouse", label: t("purchasing.warehouse"), value: o.warehouseName || "—" },
    { id: "invoice", label: t("purchasing.invoiceNo"), value: o.invoiceNo || "—" },
    { id: "invoiceDate", label: t("purchasing.invoiceDate"), value: dayText(o.invoiceDate, lang) },
    { id: "by", label: t("purchasing.createdBy"), value: by },
    ...(o.note ? [{ id: "note", label: t("purchasing.note"), value: o.note }] : []),
    // Closed with Tutup PO: when and why.
    ...(o.shortClosedAt > 0n
      ? [{ id: "shortClosed", label: t(`${K}shortClosed`), value: t(`${K}shortClosedValue`, { date: unixDay(o.shortClosedAt, lang), reason: o.shortCloseReason }) }]
      : []),
  ];

  // Rincian | Riwayat (card HS1); the status track stays above the tabs.
  const [tab, setTab] = useDocTab();
  const historyCount = useHistoryCount("po", o.id);
  return (
    <DetailPage.Root tabs={docTabs(t, historyCount)} value={tab} onValueChange={({ value }) => setTab(value)}>
      <DetailPage.Header
        back={{
          label: t("purchasing.title"),
          href: LIST,
          onClick: (e: MouseEvent<HTMLAnchorElement>) => {
            e.preventDefault();
            navigate(LIST);
          },
        }}
        media={<ClipboardListIcon />}
        title={o.poNo}
        status={<StatusBadge status={statusTone(k)} label={statusText(t, o)} />}
        subtitle={subtitle}
        actions={{ main, others, more }}
      />
      {k !== "voided" && <StatusTrack o={o} />}
      <DetailPage.Tabs>
      <DetailPage.Panel value={DETAILS_TAB} plain>
      <DetailPage.Document
        side={
          <>
            <DetailPage.Card title={t(`${K}totals`)} data-testid="card-totals">
              <TotalsCard o={o} />
            </DetailPage.Card>
            <DetailPage.Card title={t(`${K}info`)} data-testid="card-info">
              <FactList items={facts} />
            </DetailPage.Card>
            <DetailPage.Card title={t("purchasing.receipts")} count={receipts.length || undefined} data-testid="card-receipts">
              <ReceiptsCard o={o} receipts={receipts} onCancel={(r) => actions.cancelReceipt(o, r.id, r.receiptNo)} />
            </DetailPage.Card>
            {returns.length > 0 && (
              <DetailPage.Card title={t("purchasing.return.section")} count={returns.length} data-testid="card-returns">
                <ReturnsCard o={o} receipts={receipts} returns={returns} />
              </DetailPage.Card>
            )}
            {k !== "draft" && (
              <DetailPage.Card title={t("purchasing.payments")} count={payments.length || undefined} data-testid="card-payments">
                <PaymentsCard o={o} payments={payments} />
              </DetailPage.Card>
            )}
          </>
        }
      >
        <DetailPage.Card title={t("purchasing.items")} count={o.items.length} data-testid="card-lines">
          <LinesCard o={o} />
          {k === "draft" && (
            <chakra.p mt="3" mb="0" textStyle="xs" color="ink.muted">
              {t(`${K}draftHint`)}
            </chakra.p>
          )}
        </DetailPage.Card>
      </DetailPage.Document>
      </DetailPage.Panel>
      <HistoryTabPanel kind="po" id={o.id} />
      </DetailPage.Tabs>
    </DetailPage.Root>
  );
}
