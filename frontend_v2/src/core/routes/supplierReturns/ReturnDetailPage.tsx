import { Field, Input, Link, Stack, Text } from "@chakra-ui/react";
import { AppShell, DatePicker, type DetailAction, DetailPage, FormDialog, fromIsoDate, SanSkeleton, StatusBadge, toDateValue, type Ymd } from "@wargasipil/san-ui-kit";
import { CheckCheckIcon, CircleXIcon, CopyIcon, PrinterIcon, TruckIcon, Undo2Icon } from "lucide-react";
import { type MouseEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link as RouterLink, useNavigate, useParams } from "react-router";

import type { PurchaseReturn } from "@gen/purchasing_iface/v1/return_pb";

import { QueryArea } from "../../app/QueryArea";
import { errorCode } from "../../lib/errors";
import { serverFieldError } from "../../lib/formErrors";
import { notify } from "../../lib/notify";
import { momentOfDay, todayYmd } from "../cashBank/time";
import { DETAILS_TAB, docTabs, HistoryTabPanel, useDocTab, useHistoryCount } from "../history/tabs";
import { useUserNames } from "../purchasing/queries";
import { useBooks } from "../reports/queries";
import { canCancel, canSend, canSettle, sendDayError, statusKey } from "./model";
import { LinesCard, ReturnTrack, SettlementCard } from "./parts/Lines";
import { NotaRetur } from "./parts/Nota";
import { returnPath } from "./parts/Picking";
import { SettleDialog } from "./parts/SettleDialog";
import { duplicateIds, useCancelReturn, useReturn, useSendReturn } from "./queries";
import { isoText, K, LIST, statusText, unixDate, useLang } from "./words";

// ReturnDetailPage is one supplier return (/supplier-returns/:id) as a
// document (S1, ret_1.png): the track on top, rail tabs Rincian | Riwayat
// (card HS1's shared history), the goods on the left, Penyelesaian and
// Catatan on the right; one column on phones with the actions in the bottom
// bar. The solid button follows the status: Kirim (Disiapkan) -> Selesaikan
// (Dikirim, until nothing is open); Nota retur beside it; "..." Batal (only
// Disiapkan) and Duplikat.
export default function ReturnDetailPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const q = useReturn(id);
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
        {(r) => <ReturnView r={r} />}
      </QueryArea>
    </AppShell.Page>
  );
}

function ReturnView({ r }: { r: PurchaseReturn }) {
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const names = useUserNames([r.returnedBy, r.sentBy]).data;
  const who = names?.get(r.returnedBy) ?? "—";
  const [settling, setSettling] = useState(false);
  const [sending, setSending] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const k = statusKey(r.status);
  const st = statusText(t, r);
  const partly = k === "sent" && r.lineCount - r.openLineCount > 0 && !r.overdue;

  const nota: DetailAction = {
    value: "nota",
    label: t(`${K}doc.nota`),
    icon: <PrinterIcon />,
    onSelect: () => window.print(),
  };
  const main: DetailAction | undefined = canSend(r)
    ? {
        value: "send",
        label: t(`${K}doc.send`),
        icon: <TruckIcon />,
        onSelect: () => setSending(true),
      }
    : canSettle(r)
      ? {
          value: "settle",
          label: t(`${K}doc.settleBtn`),
          icon: <CheckCheckIcon />,
          onSelect: () => setSettling(true),
        }
      : undefined;
  const more: DetailAction[] = [
    {
      value: "duplicate",
      label: t(`${K}doc.duplicate`),
      icon: <CopyIcon />,
      onSelect: () => navigate(returnPath(duplicateIds(r), r.warehouseId)),
    },
    ...(canCancel(r)
      ? [
          {
            value: "cancel",
            label: t(`${K}doc.cancel`),
            icon: <CircleXIcon />,
            destructive: true,
            onSelect: () => setCancelling(true),
          },
        ]
      : []),
  ];

  const subtitle = (
    <>
      <Link asChild color="brand.fg">
        <RouterLink to={`/inventory/suppliers/${r.supplierId}?tab=returns`}>{r.supplierName || "—"}</RouterLink>
      </Link>
      {" · "}
      {t(`${K}doc.subtitleRest`, {
        date: unixDate(r.createdAt, lang),
        who,
        warehouse: r.warehouseName || "—",
      })}
      {r.poNo && (
        <>
          {" · "}
          <Link asChild color="brand.fg">
            <RouterLink to={`/purchasing/${r.purchaseOrderId}`}>{t(`${K}doc.fromPo`, { no: r.poNo })}</RouterLink>
          </Link>
        </>
      )}
      {r.sentAt > 0n && (
        <>
          {" · "}
          <span data-testid="return-sent-by">
            {t(`${K}doc.sentInfo`, { date: unixDate(r.sentAt, lang), who: (r.sentBy && names?.get(r.sentBy)) || "—" })}
          </span>
        </>
      )}
    </>
  );

  const [tab, setTab] = useDocTab();
  const historyCount = useHistoryCount("return", r.id);
  return (
    <>
      <DetailPage.Root tabs={docTabs(t, historyCount)} value={tab} onValueChange={({ value }) => setTab(value)}>
        <DetailPage.Header
          back={{
            label: t(`${K}doc.back`),
            href: LIST,
            onClick: (e: MouseEvent<HTMLAnchorElement>) => {
              e.preventDefault();
              navigate(LIST);
            },
          }}
          media={<Undo2Icon />}
          title={r.returnNo}
          status={<StatusBadge status={st.tone} label={partly ? t(`${K}status.partly`) : st.label} />}
          subtitle={subtitle}
          actions={{ main, others: [nota], more }}
        />
        <ReturnTrack r={r} />
        <DetailPage.Tabs>
          <DetailPage.Panel value={DETAILS_TAB} plain>
            <DetailPage.Document
              side={
                <>
                  <DetailPage.Card title={t(`${K}doc.settle`)} data-testid="card-settlement">
                    <SettlementCard r={r} />
                  </DetailPage.Card>
                  <DetailPage.Card title={t(`${K}doc.note`)} data-testid="card-note">
                    <Text textStyle="sm" color={r.note ? undefined : "ink.muted"}>
                      {r.note || t(`${K}doc.noNote`)}
                    </Text>
                    {r.cancelReason && (
                      <Text textStyle="sm" color="ink.muted" mt="2">
                        {t(`${K}doc.cancelReason`, { reason: r.cancelReason })}
                      </Text>
                    )}
                    {r.isLegacy && (
                      <Text textStyle="xs" color="ink.muted" mt="2">
                        {t(`${K}doc.legacy`)}
                      </Text>
                    )}
                  </DetailPage.Card>
                </>
              }
            >
              <DetailPage.Card title={t(`${K}doc.lines`)} count={r.items.length} data-testid="card-lines">
                <LinesCard r={r} />
              </DetailPage.Card>
            </DetailPage.Document>
          </DetailPage.Panel>
          <HistoryTabPanel kind="return" id={r.id} />
        </DetailPage.Tabs>
      </DetailPage.Root>
      <NotaRetur r={r} who={who} />
      {canSettle(r) && <SettleDialog r={r} open={settling} onClose={() => setSettling(false)} />}
      <SendDialog r={r} open={sending} onClose={() => setSending(false)} />
      <CancelDialog r={r} open={cancelling} onClose={() => setCancelling(false)} />
    </>
  );
}

const isoOf = (d: Ymd) => `${d.year}-${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`;

// SendDialog is Kirim (card RF1: the day the goods left, today by default;
// never in the future, never inside closed books).
function SendDialog({ r, open, onClose }: { r: PurchaseReturn; open: boolean; onClose(): void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const send = useSendReturn();
  const closedThrough = useBooks().data ?? "";
  const today = todayYmd();
  const [day, setDay] = useState(isoOf(today));
  const [tried, setTried] = useState(false);
  const problem = sendDayError(day, isoOf(today), closedThrough);
  return (
    <FormDialog
      open={open}
      onOpenChange={({ open: o }) => {
        if (!o) {
          onClose();
          setDay(isoOf(todayYmd()));
          setTried(false);
        }
      }}
      title={t(`${K}doc.sendTitle`, { no: r.returnNo })}
      description={t(`${K}doc.sendText`, { warehouse: r.warehouseName || "—" })}
      saveLabel={t(`${K}doc.send`)}
      cancelLabel={t("common.cancel")}
      onSubmit={async () => {
        setTried(true);
        if (problem) return false;
        const picked = fromIsoDate(day) ?? today;
        await send.mutateAsync({ id: r.id, sentOn: BigInt(momentOfDay(picked)) });
        notify(t(`${K}doc.sent`, { no: r.returnNo }), "success");
      }}
      onError={(err) =>
        notify.failed({
          title: t("v2.saveFailed"),
          description: serverFieldError(err).message,
          code: errorCode(err),
          error: err,
        })
      }
      data-testid="send-dialog"
    >
      <Stack gap="3">
        <Field.Root invalid={tried && !!problem}>
          <Field.Label>{t(`${K}doc.sendDate`)}</Field.Label>
          <DatePicker
            value={toDateValue(fromIsoDate(day) ?? today)}
            max={toDateValue(today)}
            onValueChange={({ iso }) => iso && setDay(iso)}
            label={t(`${K}doc.sendDate`)}
          />
          {problem && (
            <Field.ErrorText>
              {problem === "future" ? t(`${K}doc.sendFuture`) : t(`${K}doc.sendClosed`, { date: isoText(closedThrough, lang) })}
            </Field.ErrorText>
          )}
        </Field.Root>
        <Text textStyle="sm" color="ink.muted">
          {t(`${K}doc.sendNota`)}
        </Text>
      </Stack>
    </FormDialog>
  );
}

function CancelDialog({ r, open, onClose }: { r: PurchaseReturn; open: boolean; onClose(): void }) {
  const { t } = useTranslation();
  const cancel = useCancelReturn();
  const [reason, setReason] = useState("");
  // Batal needs a reason (card BF2; the server refuses an empty one too).
  const [missing, setMissing] = useState(false);
  return (
    <FormDialog
      open={open}
      onOpenChange={({ open: o }) => {
        if (!o) {
          onClose();
          setReason("");
          setMissing(false);
        }
      }}
      title={t(`${K}doc.cancelTitle`, { no: r.returnNo })}
      description={t(`${K}doc.cancelText`)}
      saveLabel={t(`${K}doc.cancel`)}
      cancelLabel={t(`${K}doc.keep`)}
      onSubmit={async ({ form }) => {
        if (!reason.trim()) {
          setMissing(true);
          (form.elements.namedItem("reason") as HTMLElement | null)?.focus();
          return false;
        }
        await cancel.mutateAsync({ id: r.id, reason: reason.trim() });
        notify(t(`${K}doc.cancelled`, { no: r.returnNo }), "success");
      }}
      onError={(err) =>
        notify.failed({
          title: t("v2.saveFailed"),
          description: serverFieldError(err).message,
          code: errorCode(err),
          error: err,
        })
      }
      data-testid="cancel-dialog"
    >
      <Field.Root required invalid={missing}>
        <Field.Label>
          {t(`${K}doc.cancelReasonLabel`)}
          <Field.RequiredIndicator />
        </Field.Label>
        <Input
          name="reason"
          value={reason}
          placeholder={t(`${K}doc.cancelReasonPh`)}
          onChange={(e) => {
            setReason(e.target.value);
            if (e.target.value.trim()) setMissing(false);
          }}
        />
        <Field.ErrorText>{t(`${K}doc.cancelReasonRequired`)}</Field.ErrorText>
      </Field.Root>
    </FormDialog>
  );
}
