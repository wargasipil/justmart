import { chakra, Stack } from "@chakra-ui/react";
import { type Column, type Lang, StatusBadge } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";

import type { TransferRequest, TransferRequestStatus } from "@gen/warehouse_iface/v1/transfer_request_pb";

import { num, unixDate, unixDateTime } from "./format";
import { statusLook } from "./requests";

export type ReqColumn = "no" | "date" | "route" | "lines" | "by" | "status";

export const requestRoute = (r: TransferRequest) => `${r.fromWarehouseName || "—"} → ${r.toWarehouseName || "—"}`;

// RequestStatus is a request's chip: Menunggu (amber), Disetujui (green),
// Ditolak (red), Dibatalkan (grey).
export function RequestStatus({ status, t }: { status: TransferRequestStatus; t: TFunction }) {
  const look = statusLook(status);
  return <StatusBadge status={look.tone} size="sm" label={t(`v2.transfers.req.status.${look.key}`)} />;
}

interface Opts {
  t: TFunction;
  lang: Lang;
  phone: boolean;
}

// requestColumns: the request list's columns. The number leads, then the day,
// the route, what it holds, who asked and the status chip. Phone cards: the
// number with the route and contents under it, the status as the badge.
export function requestColumns({ t, lang, phone }: Opts): Column<TransferRequest, ReqColumn>[] {
  const k = "v2.transfers.req.col.";
  const lines = (r: TransferRequest) => t("v2.transfers.req.lines", { n: r.lineCount, qty: num(r.totalQty, lang) });
  const no: Column<TransferRequest, ReqColumn> = {
    key: "no",
    header: t(`${k}no`),
    sortable: false,
    cell: (r) => (
      <Stack as="span" gap="0" minW="0">
        <chakra.span fontFamily="mono" fontWeight="semibold" color="ink">
          {r.requestNo}
        </chakra.span>
        {phone && (
          <chakra.span textStyle="xs" color="ink.muted" truncate>
            {requestRoute(r)} · {unixDate(r.createdAt, lang)}
          </chakra.span>
        )}
        {phone && (
          <chakra.span textStyle="xs" color="ink.muted" truncate>
            {lines(r)} · {r.requestedByName || "—"}
          </chakra.span>
        )}
      </Stack>
    ),
    card: "title",
  };
  const status: Column<TransferRequest, ReqColumn> = {
    key: "status",
    header: t(`${k}status`),
    sortable: false,
    cell: (r) => <RequestStatus status={r.status} t={t} />,
    card: "badge",
  };
  if (phone) return [no, status];
  return [
    no,
    { key: "date", header: t(`${k}date`), sortable: false, cell: (r) => unixDateTime(r.createdAt, lang), width: "12rem" },
    { key: "route", header: t(`${k}route`), sortable: false, cell: (r) => <chakra.span fontWeight="medium">{requestRoute(r)}</chakra.span> },
    { key: "lines", header: t(`${k}lines`), sortable: false, cell: lines },
    { key: "by", header: t(`${k}by`), sortable: false, cell: (r) => r.requestedByName || "—" },
    status,
  ];
}
