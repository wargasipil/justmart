import { Field, Input, Link, Stack, Text } from "@chakra-ui/react";
import { AppShell, type DetailAction, DetailPage, FormDialog, SanSkeleton, StatusBadge } from "@wargasipil/san-ui-kit";
import { CheckCheckIcon, CircleXIcon, CopyIcon, PrinterIcon, TruckIcon, Undo2Icon } from "lucide-react";
import { type MouseEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link as RouterLink, useNavigate, useParams } from "react-router";

import type { PurchaseReturn } from "@gen/purchasing_iface/v1/return_pb";

import { DOCUMENT_WIDTH } from "../../app/pageWidth";
import { QueryArea } from "../../app/QueryArea";
import { errorCode } from "../../lib/errors";
import { serverFieldError } from "../../lib/formErrors";
import { notify } from "../../lib/notify";
import { DETAILS_TAB, docTabs, HistoryTabPanel, useDocTab, useHistoryCount } from "../history/tabs";
import { useUserNames } from "../purchasing/queries";
import { canCancel, canSend, canSettle, statusKey } from "./model";
import { LinesCard, ReturnTrack, SettlementCard } from "./parts/Lines";
import { NotaRetur } from "./parts/Nota";
import { returnPath } from "./parts/Picking";
import { SettleDialog } from "./parts/SettleDialog";
import { duplicateIds, useCancelReturn, useReturn, useSendReturn } from "./queries";
import { K, LIST, statusText, unixDate, useLang } from "./words";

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
    <AppShell.Page width={DOCUMENT_WIDTH} back={{ href: LIST, onClick: () => navigate(LIST) }}>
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
  const who = useUserNames([r.returnedBy]).data?.get(r.returnedBy) ?? "—";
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
          {tab === DETAILS_TAB ? (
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
          ) : (
            <HistoryTabPanel kind="return" id={r.id} />
          )}
        </DetailPage.Tabs>
      </DetailPage.Root>
      <NotaRetur r={r} who={who} />
      {canSettle(r) && <SettleDialog r={r} open={settling} onClose={() => setSettling(false)} />}
      <SendDialog r={r} open={sending} onClose={() => setSending(false)} />
      <CancelDialog r={r} open={cancelling} onClose={() => setCancelling(false)} />
    </>
  );
}

function SendDialog({ r, open, onClose }: { r: PurchaseReturn; open: boolean; onClose(): void }) {
  const { t } = useTranslation();
  const send = useSendReturn();
  return (
    <FormDialog
      open={open}
      onOpenChange={({ open: o }) => !o && onClose()}
      title={t(`${K}doc.sendTitle`, { no: r.returnNo })}
      description={t(`${K}doc.sendText`, { warehouse: r.warehouseName || "—" })}
      saveLabel={t(`${K}doc.send`)}
      cancelLabel={t("common.cancel")}
      onSubmit={async () => {
        await send.mutateAsync({ id: r.id, sentOn: 0n });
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
      <Text textStyle="sm" color="ink.muted">
        {t(`${K}doc.sendNota`)}
      </Text>
    </FormDialog>
  );
}

function CancelDialog({ r, open, onClose }: { r: PurchaseReturn; open: boolean; onClose(): void }) {
  const { t } = useTranslation();
  const cancel = useCancelReturn();
  const [reason, setReason] = useState("");
  return (
    <FormDialog
      open={open}
      onOpenChange={({ open: o }) => {
        if (!o) {
          onClose();
          setReason("");
        }
      }}
      title={t(`${K}doc.cancelTitle`, { no: r.returnNo })}
      description={t(`${K}doc.cancelText`)}
      saveLabel={t(`${K}doc.cancel`)}
      cancelLabel={t(`${K}doc.keep`)}
      onSubmit={async () => {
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
      <Field.Root>
        <Field.Label>{t(`${K}doc.cancelReasonLabel`)}</Field.Label>
        <Input value={reason} placeholder={t(`${K}doc.cancelReasonPh`)} onChange={(e) => setReason(e.target.value)} />
      </Field.Root>
    </FormDialog>
  );
}
