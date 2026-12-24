import { Alert, chakra, Field, Stack, Textarea } from "@chakra-ui/react";
import { AppShell, type Column, confirm, DataTable, DetailPage, FactList, FormDialog, SanSkeleton } from "@wargasipil/san-ui-kit";
import { notify } from "../../lib/notify";
import { CheckIcon, InboxIcon, RepeatIcon, XIcon } from "lucide-react";
import { type MouseEvent, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router";

import { type TransferRequest, type TransferRequestLine, TransferRequestStatus } from "@gen/warehouse_iface/v1/transfer_request_pb";

import { QueryArea } from "../../app/QueryArea";
import { errorCode } from "../../lib/errors";
import { serverFieldError } from "../../lib/formErrors";
import { num, unixDateTime, useLang } from "./format";
import { RequestStatus, requestRoute } from "./requestColumns";
import { useApproveRequest, useCancelRequest, useRejectRequest, useRequest } from "./requestQueries";
import { requestActions, shortLines } from "./requests";
import { DOCUMENT_WIDTH } from "../../app/pageWidth";

const LIST = "/inventory/transfers";
const k = "v2.transfers.req.";

// RequestDetailPage is one transfer request as a document
// (/inventory/transfers/requests/:id; one page without tabs, like a
// transfer): what is asked (product, quantity, what the source can move of it
// now, flagged when short) on the left, the facts on the right. While it
// waits, a viewer who may decide (a member of the source, owner/admin) gets
// the solid Setujui (asks first: it moves stock now, lots picked FEFO then)
// and Tolak (a reason is required); its requester gets Batalkan in the "..."
// menu (asks first). Approved: a link to the transfer it made.
export default function RequestDetailPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const q = useRequest(id);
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
        {(r) => <RequestView r={r} />}
      </QueryArea>
    </AppShell.Page>
  );
}

type LineCol = "product" | "qty" | "available";

function RequestView({ r }: { r: TransferRequest }) {
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const approve = useApproveRequest();
  const cancel = useCancelRequest();
  const [rejecting, setRejecting] = useState(0);
  const can = requestActions(r);
  const short = shortLines(r);
  const shortIds = new Set(short.map((l) => l.productId));
  const waiting = r.status === TransferRequestStatus.REQUESTED;

  const columns = useMemo<Column<TransferRequestLine, LineCol>[]>(
    () => [
      {
        key: "product",
        header: t(`${k}doc.col.product`),
        sortable: false,
        cell: (l) => (
          <Stack as="span" gap="0" minW="0">
            <chakra.span color="ink" fontWeight="medium">
              {l.productName || "—"}
            </chakra.span>
            <chakra.span textStyle="xs" color="ink.muted" fontFamily="mono">
              {l.productSku}
            </chakra.span>
          </Stack>
        ),
        card: "title",
      },
      {
        key: "qty",
        header: t(`${k}doc.col.qty`),
        sortable: false,
        numeric: true,
        cell: (l) => `${num(l.qty, lang)} ${l.baseUnit}`,
        card: "badge",
      },
      {
        key: "available",
        header: t(`${k}doc.col.available`),
        sortable: false,
        numeric: true,
        cell: (l) =>
          !waiting ? (
            "—"
          ) : (
            <chakra.span color={shortIds.has(l.productId) ? "red.fg" : "ink"} data-testid={`avail-${l.productSku}`}>
              {num(l.available, lang)} {l.baseUnit}
              {shortIds.has(l.productId) && (
                <chakra.span textStyle="xs" ms="1">
                  ({t(`${k}doc.short`, { n: num(BigInt(l.qty) - l.available, lang) })})
                </chakra.span>
              )}
            </chakra.span>
          ),
        card: "meta",
      },
    ],
    [t, lang, waiting, shortIds],
  );

  const decidedLabel = r.status === TransferRequestStatus.CANCELLED ? t(`${k}doc.cancelledBy`) : t(`${k}doc.decidedBy`);
  const facts = [
    { id: "status", label: t(`${k}doc.status`), value: <RequestStatus status={r.status} t={t} /> },
    { id: "from", label: t(`${k}doc.from`), value: r.fromWarehouseName || "—" },
    { id: "to", label: t(`${k}doc.to`), value: r.toWarehouseName || "—" },
    { id: "by", label: t(`${k}doc.by`), value: r.requestedByName || "—" },
    { id: "when", label: t(`${k}doc.when`), value: unixDateTime(r.createdAt, lang) },
    { id: "total", label: t(`${k}doc.total`), value: num(r.totalQty, lang) },
    { id: "note", label: t(`${k}doc.note`), value: r.note || "—" },
    ...(r.decidedAt
      ? [
          { id: "decidedBy", label: decidedLabel, value: r.decidedByName || "—" },
          { id: "decidedAt", label: t(`${k}doc.decidedAt`), value: unixDateTime(r.decidedAt, lang) },
        ]
      : []),
    ...(r.rejectReason ? [{ id: "reason", label: t(`${k}doc.reason`), value: r.rejectReason }] : []),
    ...(can.openTransfer
      ? [
          {
            id: "transfer",
            label: t(`${k}doc.transfer`),
            value: (
              <chakra.a
                href={`${LIST}/${r.transferId}`}
                color="brand.fg"
                fontFamily="mono"
                onClick={(e: MouseEvent<HTMLAnchorElement>) => {
                  e.preventDefault();
                  navigate(`${LIST}/${r.transferId}`);
                }}
              >
                {r.transferNo}
              </chakra.a>
            ),
          },
        ]
      : []),
  ];

  // confirm() toasts a failure itself (the mutations are silentError); the
  // rethrow carries the translated server reason instead of the raw token.
  const translated = (err: unknown) => new Error(serverFieldError(err).message);
  const doApprove = () =>
    confirm({
      title: t(`${k}approveTitle`, { no: r.requestNo }),
      description: t(`${k}approveText`, { from: r.fromWarehouseName, to: r.toWarehouseName }),
      confirmLabel: t(`${k}approve`),
      onConfirm: async () => {
        try {
          const res = await approve.mutateAsync(r.id);
          notify(t(`${k}approved`, { no: r.requestNo, trf: res.transfer?.transferNo ?? "" }), "success");
        } catch (err) {
          throw translated(err);
        }
      },
    });
  const doCancel = () =>
    confirm({
      title: t(`${k}cancelTitle`, { no: r.requestNo }),
      description: t(`${k}cancelText`),
      confirmLabel: t(`${k}cancel`),
      destructive: true,
      onConfirm: async () => {
        try {
          await cancel.mutateAsync(r.id);
          notify(t(`${k}cancelled`, { no: r.requestNo }), "success");
        } catch (err) {
          throw translated(err);
        }
      },
    });

  return (
    <>
      <DetailPage.Root tabs={[]}>
        <DetailPage.Header
          back={{
            label: t(`${k}doc.back`),
            href: LIST,
            onClick: (e: MouseEvent<HTMLAnchorElement>) => {
              e.preventDefault();
              navigate(LIST);
            },
          }}
          media={<InboxIcon />}
          title={r.requestNo}
          status={<RequestStatus status={r.status} t={t} />}
          subtitle={`${requestRoute(r)} · ${unixDateTime(r.createdAt, lang)}`}
          actions={{
            main: can.approve ? { value: "approve", label: t(`${k}approve`), icon: <CheckIcon />, onSelect: () => void doApprove() } : undefined,
            others: [
              ...(can.reject ? [{ value: "reject", label: t(`${k}reject`), icon: <XIcon />, onSelect: () => setRejecting((n) => n + 1) }] : []),
              ...(can.openTransfer
                ? [
                    {
                      value: "transfer",
                      label: t(`${k}doc.openTransfer`, { no: r.transferNo }),
                      icon: <RepeatIcon />,
                      onSelect: () => navigate(`${LIST}/${r.transferId}`),
                    },
                  ]
                : []),
            ],
            more: can.cancel ? [{ value: "cancel", label: t(`${k}cancel`), destructive: true, onSelect: () => void doCancel() }] : undefined,
          }}
        />
        <DetailPage.Document
          side={
            <DetailPage.Card title={t(`${k}doc.info`)} data-testid="card-info">
              <FactList items={facts} />
              {waiting && (
                <chakra.p mt="3" mb="0" textStyle="xs" color="ink.muted">
                  {t(`${k}doc.fefo`)}
                </chakra.p>
              )}
            </DetailPage.Card>
          }
        >
          {short.length > 0 && (
            <Alert.Root status="warning" mb="3" data-testid="short-alert">
              <Alert.Indicator />
              <Alert.Title>{t(`${k}doc.shortNote`, { name: r.fromWarehouseName, n: short.length })}</Alert.Title>
            </Alert.Root>
          )}
          <DetailPage.Card title={t(`${k}doc.items`)} count={t(`${k}doc.itemsCount`, { n: r.lines.length })} data-testid="card-items">
            <DataTable.Root<TransferRequestLine, LineCol>
              rows={r.lines}
              columns={columns}
              rowKey={(l) => l.productId}
              label={t(`${k}doc.items`)}
              size="sm"
            >
              <DataTable.Table />
            </DataTable.Root>
          </DetailPage.Card>
        </DetailPage.Document>
      </DetailPage.Root>
      {rejecting > 0 && <RejectDialog key={rejecting} r={r} onDone={() => setRejecting(0)} />}
    </>
  );
}

// RejectDialog asks for the reason (required) and turns the request down.
function RejectDialog({ r, onDone }: { r: TransferRequest; onDone(): void }) {
  const { t } = useTranslation();
  const reject = useRejectRequest();
  const [open, setOpen] = useState(true);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <FormDialog
      open={open}
      onOpenChange={({ open: o }) => {
        setOpen(o);
        if (!o) onDone();
      }}
      title={t(`${k}rejectTitle`, { no: r.requestNo })}
      size="sm"
      saveLabel={t(`${k}rejectSave`)}
      cancelLabel={t("common.cancel")}
      onSubmit={async () => {
        if (!reason.trim()) {
          setError(t("validation.required"));
          return false;
        }
        await reject.mutateAsync({ id: r.id, reason: reason.trim() });
        notify(t(`${k}rejected`, { no: r.requestNo }), "success");
      }}
      onError={(err) => {
        const fe = serverFieldError(err);
        if (fe.field === "reason") setError(fe.message);
        else notify.failed({ title: t("v2.saveFailed"), description: fe.message, code: errorCode(err), error: err });
      }}
      data-testid="reject-dialog"
    >
      <Field.Root required invalid={error !== null}>
        <Field.Label>
          {t(`${k}rejectReason`)}
          <Field.RequiredIndicator />
        </Field.Label>
        <Textarea
          rows={3}
          autoresize
          value={reason}
          onChange={(e) => {
            setReason(e.target.value);
            setError(null);
          }}
          placeholder={t(`${k}rejectPlaceholder`)}
          data-testid="reject-reason"
        />
        <Field.ErrorText>{error}</Field.ErrorText>
      </Field.Root>
    </FormDialog>
  );
}
