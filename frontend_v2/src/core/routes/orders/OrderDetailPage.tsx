import { Alert, Box, Flex, Stack, Text } from "@chakra-ui/react";
import { AppShell, type DetailAction, DetailPage, FactList, formatShortDate, SanSkeleton } from "@wargasipil/san-ui-kit";
import { BanknoteIcon, CopyIcon, MessageCircleIcon, PrinterIcon, ReceiptTextIcon, Undo2Icon } from "lucide-react";
import { Fragment, type MouseEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router";

import { PaymentSource, type Sale, SaleStatus, TenderMethod } from "@gen/pos_iface/v1/sale_pb";

import { QueryArea } from "../../app/QueryArea";
import { DETAILS_TAB, docTabs, HistoryTabPanel, useDocTab, useHistoryCount } from "../history/tabs";
import { useAuth } from "../../lib/auth";
import { hasRole, MANAGERS } from "../../lib/roles";
import { usePack } from "../../pack/active";
import { ymdOfIso } from "../credit/model";
import { useMyWarehouses } from "../stock/queries";
import { useLang } from "../suppliers/format";
import { canRefund } from "./model/orders";
import { customerText, payText, SaleStatusBadge } from "./parts/rows";
import { useOrder, useRefundWindow, useUserNames } from "./queries";
import { useOrderActions } from "./useOrderActions";
import { K, LIST, moment, money, saleMoment } from "./words";
import { DOCUMENT_WIDTH } from "../../app/pageWidth";

// OrderDetailPage is one sale (/orders/:id) as a document: the items on the
// left with the payment under them (credit sales show the down payment,
// what was paid and what is still owed, and every payment received);
// Informasi on the right (customer, prescription, cashier, warehouse, the
// refund's reason). The solid main action prints the receipt; WA and
// "Duplikat ke kasir" beside it; "Terima pembayaran" leads on an owed
// credit sale; Refund (red, asks the reason) in "..." within the window.
export default function OrderDetailPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const q = useOrder(id);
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
        {(s) => <SaleView s={s} />}
      </QueryArea>
    </AppShell.Page>
  );
}

function Row({ label, value, strong, tone }: { label: ReactNode; value: ReactNode; strong?: boolean; tone?: string }) {
  return (
    <Flex justify="space-between" gap="3" py="1" fontWeight={strong ? "semibold" : undefined} textStyle={strong ? "md" : "sm"}>
      <Text color={strong ? "ink" : "ink.muted"}>{label}</Text>
      <Text fontVariantNumeric="tabular-nums" color={tone}>
        {value}
      </Text>
    </Flex>
  );
}

function SaleView({ s }: { s: Sale }) {
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const { user } = useAuth();
  const manager = hasRole(user?.role, MANAGERS);
  // A sale from pharmacy days keeps its prescription; only a pharmacy shows it
  // (the Resep page is not there in another shop).
  const pack = usePack();
  const rx = pack.features.prescriptions;
  const sections = pack.orderDetailSections ?? [];
  const { actions, dialogs } = useOrderActions();
  const windowDays = useRefundWindow(manager).data;
  const names = useUserNames([s.cashierUserId, ...s.payments.map((p) => p.userId)]).data;
  const warehouse = useMyWarehouses().data?.find((w) => w.id === s.warehouseId)?.name ?? "—";
  const m = saleMoment(s, lang);
  const done = s.status === SaleStatus.COMPLETED;
  const owed = done && s.isCredit && s.outstanding > 0n;
  const refundable = manager && canRefund(s, windowDays);
  const cashier = names?.get(s.cashierUserId) ?? "…";
  const day = (iso: string) => {
    const d = ymdOfIso(iso);
    return d ? formatShortDate(d, lang) : "—";
  };

  const printAction: DetailAction = { value: "print", label: t(`${K}print`), icon: <PrinterIcon />, onSelect: () => actions.print(s) };
  const receive: DetailAction = { value: "receive", label: t(`${K}receive`), icon: <BanknoteIcon />, onSelect: () => actions.receive(s) };
  const wa: DetailAction = { value: "wa", label: t(`${K}sendWa`), icon: <MessageCircleIcon />, onSelect: () => actions.sendWa(s) };
  const copy: DetailAction = { value: "copy", label: t(`${K}duplicate`), icon: <CopyIcon />, onSelect: () => actions.duplicate(s) };
  const live = s.status !== SaleStatus.DRAFT;
  const main = owed ? receive : live ? printAction : copy;
  const others = owed ? [printAction, wa, copy] : live ? [wa, copy] : [];
  const more: DetailAction[] = refundable
    ? [{ value: "refund", label: t(`${K}refund`), icon: <Undo2Icon />, destructive: true, onSelect: () => actions.refund(s) }]
    : [];

  const info = [
    { id: "customer", label: t(`${K}customer`), value: s.customerId ? <Link to={`/customers/${s.customerId}`}>{customerText(t, s)}</Link> : customerText(t, s) },
    ...(rx && s.prescriptionId ? [{ id: "rx", label: t(`${K}rx`), value: <Link to={`/prescriptions/${s.prescriptionId}`}>{t(`${K}rx`)}</Link> }] : []),
    { id: "cashier", label: t(`${K}cashier`), value: cashier },
    { id: "warehouse", label: t(`${K}warehouse`), value: warehouse },
    { id: "pay", label: t(`${K}col.pay`), value: payText(t, s) },
    ...(s.status === SaleStatus.REFUNDED
      ? [
          { id: "reason", label: t(`${K}reason`), value: s.refundReason || "—" },
          { id: "restocked", label: t(`${K}restocked`), value: s.refundRestocked ? t(`${K}yes`) : t(`${K}no`) },
        ]
      : []),
  ];

  const cash = s.paymentSource === PaymentSource.CASH;
  const paidAtTill = s.isCredit ? s.downPayment : s.paidAmount;
  // Rincian | Riwayat (card HS1).
  const [tab, setTab] = useDocTab();
  const historyCount = useHistoryCount("sale", s.id);
  return (
    <DetailPage.Root tabs={docTabs(t, historyCount)} value={tab} onValueChange={({ value }) => setTab(value)}>
      <DetailPage.Header
        back={{
          label: t(`${K}back`),
          href: LIST,
          onClick: (e: MouseEvent<HTMLAnchorElement>) => {
            e.preventDefault();
            navigate(LIST);
          },
        }}
        media={<ReceiptTextIcon />}
        title={s.saleNo}
        status={<SaleStatusBadge s={s} />}
        subtitle={t(`${K}subtitle`, { date: m.date, time: m.time, cashier, warehouse })}
        actions={{ main, others, more }}
      />
      {manager && done && windowDays !== undefined && windowDays > 0 && !refundable && (
        <Alert.Root status="info" size="sm" mb="4">
          <Alert.Indicator />
          <Alert.Title fontWeight="normal">{t(`${K}refundWindow`, { n: windowDays })}</Alert.Title>
        </Alert.Root>
      )}
      <DetailPage.Tabs>
      {tab === DETAILS_TAB ? (
      <DetailPage.Document
        side={
          <DetailPage.Card title={t(`${K}info`)} data-testid="card-info">
            <FactList items={info} />
          </DetailPage.Card>
        }
      >
        <DetailPage.Card title={t(`${K}items`)} count={s.items.length} data-testid="card-items">
          <Stack gap="0">
            {s.items.map((it) => (
              <Flex key={it.id} justify="space-between" gap="3" py="2.5" borderBottomWidth="1px" borderColor="border">
                <Box minW="0">
                  <Text fontWeight="medium">{it.productName}</Text>
                  <Text textStyle="xs" color="ink.muted">
                    {[
                      t(`${K}lineQty`, { n: it.qty, unit: it.unitName, price: money(it.unitPriceSnapshot, lang) }),
                      it.tierMinQty > 0 ? t(`${K}lineTier`) : "",
                      it.lineDiscount > 0n ? t(`${K}lineDiscount`, { value: money(it.lineDiscount, lang) }) : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                </Box>
                <Text fontVariantNumeric="tabular-nums" whiteSpace="nowrap">
                  {money(it.lineTotal, lang)}
                </Text>
              </Flex>
            ))}
          </Stack>
          <Box mt="3" data-testid="sale-totals">
            <Row label={t(`${K}subtotal`)} value={money(s.subtotal, lang)} />
            {s.cartDiscount > 0n && <Row label={t(`${K}discount`)} value={`− ${money(s.cartDiscount, lang)}`} />}
            {s.biayaJasa > 0n && <Row label={t(`${K}fee`)} value={money(s.biayaJasa, lang)} />}
            {s.serviceCharge > 0n && (
              <Row label={t(`${K}service`, { rate: `${(s.serviceChargeBp / 100).toLocaleString(lang === "en" ? "en-GB" : "id-ID", { maximumFractionDigits: 2 })}%` })} value={money(s.serviceCharge, lang)} />
            )}
            <Row label={t(`${K}total`)} value={money(s.total, lang)} strong />
            {s.isCredit ? (
              <>
                <Row label={t(`${K}downPayment`)} value={money(s.downPayment, lang)} />
                <Row label={t(`${K}due`)} value={day(s.dueDate)} />
                <Row label={t(`${K}paidSoFar`)} value={money(s.settledAmount, lang)} />
                {done && <Row label={t(`${K}owed`)} value={money(s.outstanding, lang)} strong tone={s.outstanding > 0n ? "orange.fg" : undefined} />}
              </>
            ) : s.tenders.length > 0 ? (
              // Bagi bayar: one row per part, then the cash part's change.
              <>
                {s.tenders.map((x) => (
                  <Row
                    key={x.id}
                    label={t(`${K}tender`, { method: t(`${K}tenderKind.${x.method === TenderMethod.CASH ? "cash" : x.method === TenderMethod.QRIS ? "qris" : "card"}`) })}
                    value={money(x.method === TenderMethod.CASH && x.received > x.amount ? x.received : x.amount, lang)}
                  />
                ))}
                {s.paidAmount > s.total && <Row label={t(`${K}change`)} value={money(s.paidAmount - s.total, lang)} />}
              </>
            ) : (
              paidAtTill > 0n && (
                <>
                  <Row label={cash ? t(`${K}paidCash`) : t(`${K}paidOther`)} value={money(paidAtTill, lang)} />
                  {cash && s.paidAmount > s.total && <Row label={t(`${K}change`)} value={money(s.paidAmount - s.total, lang)} />}
                </>
              )
            )}
            {s.status === SaleStatus.REFUNDED && <Row label={t(`${K}refundedAmount`)} value={money(s.refundAmount, lang)} tone="red.fg" />}
          </Box>
        </DetailPage.Card>
        {s.payments.length > 0 && (
          <DetailPage.Card title={t(`${K}payments`)} count={s.payments.length} data-testid="card-payments">
            {s.payments.map((p) => {
              const pm = moment(p.paidAt, lang);
              return (
                <Flex key={p.id} justify="space-between" gap="3" py="2" borderBottomWidth="1px" borderColor="border" _last={{ borderBottomWidth: "0" }}>
                  <Box>
                    <Text textStyle="sm">
                      {pm.date} {pm.time}
                    </Text>
                    <Text textStyle="xs" color="ink.muted">
                      {[names?.get(p.userId), p.note].filter(Boolean).join(" · ")}
                    </Text>
                  </Box>
                  <Text fontVariantNumeric="tabular-nums">{money(p.amount, lang)}</Text>
                </Flex>
              );
            })}
          </DetailPage.Card>
        )}
        {/* A pack's own sections of an order (card R8: the restaurant's kitchen tickets). */}
        {sections.map((sec) => (
          <Fragment key={sec.id}>{sec.render(s)}</Fragment>
        ))}
      </DetailPage.Document>
      ) : (
        <HistoryTabPanel kind="sale" id={s.id} />
      )}
      </DetailPage.Tabs>
      {dialogs}
    </DetailPage.Root>
  );
}
