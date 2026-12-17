import { chakra, Stack } from "@chakra-ui/react";
import type { Column, Lang } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";

import type { StockTransfer } from "@gen/warehouse_iface/v1/transfer_pb";

import { unixDate, unixDateTime } from "./format";

export type TrfColumn = "no" | "date" | "route" | "note" | "by";

interface Opts {
  t: TFunction;
  lang: Lang;
  // who recorded each transfer, by user id.
  names?: ReadonlyMap<string, string>;
  phone: boolean;
}

export const routeText = (r: StockTransfer) => `${r.fromWarehouseName || "—"} → ${r.toWarehouseName || "—"}`;

// transferColumns: the list's columns (kit guidelines section 6, rule 1). The
// server pages and orders the list (newest first), so nothing sorts here. A
// transfer is a document: the number leads, then the day, the route, the note
// and who recorded it. ListTransfers sends no lines, so the count of lines /
// total quantity shows on the transfer's own page only. Phone cards: the number
// with the route under it, the day as the badge.
export function transferColumns({ t, lang, names, phone }: Opts): Column<StockTransfer, TrfColumn>[] {
  const k = "v2.transfers.col.";
  const by = (r: StockTransfer) => names?.get(r.createdBy) ?? "—";
  const no: Column<StockTransfer, TrfColumn> = {
    key: "no",
    header: t(`${k}no`),
    sortable: false,
    cell: (r) => (
      <Stack as="span" gap="0" minW="0">
        <chakra.span fontFamily="mono" fontWeight="semibold" color="ink">
          {r.transferNo}
        </chakra.span>
        {phone && (
          <chakra.span textStyle="xs" color="ink.muted" truncate>
            {routeText(r)}
            {r.note ? ` · ${r.note}` : ""}
          </chakra.span>
        )}
      </Stack>
    ),
    card: "title",
  };
  if (phone) {
    return [no, { key: "date", header: t(`${k}date`), sortable: false, cell: (r) => unixDate(r.createdAt, lang), card: "badge" }];
  }
  return [
    no,
    { key: "date", header: t(`${k}date`), sortable: false, cell: (r) => unixDateTime(r.createdAt, lang), width: "12rem" },
    { key: "route", header: t(`${k}route`), sortable: false, cell: (r) => <chakra.span fontWeight="medium">{routeText(r)}</chakra.span> },
    {
      key: "note",
      header: t(`${k}note`),
      sortable: false,
      cell: (r) => (
        <chakra.span color="ink.muted" truncate display="block" maxW="18rem">
          {r.note || "—"}
        </chakra.span>
      ),
    },
    { key: "by", header: t(`${k}by`), sortable: false, cell: by },
  ];
}
