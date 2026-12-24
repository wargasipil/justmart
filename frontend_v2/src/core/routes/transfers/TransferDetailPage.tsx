import { chakra, Stack } from "@chakra-ui/react";
import { AppShell, type Column, DataTable, DetailPage, FactList, SanSkeleton } from "@wargasipil/san-ui-kit";
import { ArrowLeftRightIcon, RepeatIcon } from "lucide-react";
import { type MouseEvent, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router";

import type { StockTransfer, StockTransferLine } from "@gen/warehouse_iface/v1/transfer_pb";

import { QueryArea } from "../../app/QueryArea";
import { expiryText, num, unixDateTime, useLang } from "./format";
import { useTransfer, useUserNames } from "./queries";
import { useTransferDialog } from "./useTransferDialog";
import { DOCUMENT_WIDTH } from "../../app/pageWidth";

const LIST = "/inventory/transfers";

// TransferDetailPage is one transfer as a document (/inventory/transfers/:id;
// kit Detail pages rule 2, one page without tabs): its lines (product, batch,
// expiry, quantity) on the left, the facts on the right; one column on phones.
// Transfers cannot be edited or voided (the backend has no such RPC); the one
// action moves stock back (a new transfer the other way, empty form).
export default function TransferDetailPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const q = useTransfer(id);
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
        {(tr) => <TransferView tr={tr} />}
      </QueryArea>
    </AppShell.Page>
  );
}

type LineCol = "product" | "batch" | "expiry" | "qty";

function TransferView({ tr }: { tr: StockTransfer }) {
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const move = useTransferDialog();
  const by = useUserNames([tr.createdBy]).data?.get(tr.createdBy) ?? "—";
  const k = "v2.transfers.doc.";
  const total = tr.lines.reduce((s, l) => s + l.qty, 0);
  const noExpiry = t(`${k}noExpiry`);

  const columns = useMemo<Column<StockTransferLine, LineCol>[]>(
    () => [
      {
        key: "product",
        header: t(`${k}col.product`),
        sortable: false,
        cell: (l) => (
          <chakra.span color="ink" fontWeight="medium">
            {l.productName || "—"}
          </chakra.span>
        ),
        card: "title",
      },
      {
        key: "batch",
        header: t(`${k}col.batch`),
        sortable: false,
        cell: (l) => <chakra.span fontFamily="mono">{l.batchNumber || "—"}</chakra.span>,
        card: "meta",
      },
      { key: "expiry", header: t(`${k}col.expiry`), sortable: false, cell: (l) => expiryText(l.expiryDate, lang, noExpiry), card: "meta" },
      { key: "qty", header: t(`${k}col.qty`), sortable: false, numeric: true, cell: (l) => num(l.qty, lang), card: "badge" },
    ],
    [t, lang, noExpiry],
  );

  const facts = [
    { id: "from", label: t(`${k}from`), value: tr.fromWarehouseName || "—" },
    { id: "to", label: t(`${k}to`), value: tr.toWarehouseName || "—" },
    { id: "when", label: t(`${k}when`), value: unixDateTime(tr.createdAt, lang) },
    { id: "by", label: t(`${k}by`), value: by },
    { id: "total", label: t(`${k}total`), value: num(total, lang) },
    { id: "note", label: t(`${k}note`), value: tr.note || "—" },
    ...(tr.requestId
      ? [
          {
            id: "request",
            label: t("v2.transfers.req.fromRequest"),
            value: (
              <chakra.a
                href={`${LIST}/requests/${tr.requestId}`}
                color="brand.fg"
                fontFamily="mono"
                onClick={(e: MouseEvent<HTMLAnchorElement>) => {
                  e.preventDefault();
                  navigate(`${LIST}/requests/${tr.requestId}`);
                }}
              >
                {tr.requestNo}
              </chakra.a>
            ),
          },
        ]
      : []),
  ];

  return (
    <>
      <DetailPage.Root tabs={[]}>
        <DetailPage.Header
          back={{
            label: t(`${k}back`),
            href: LIST,
            onClick: (e: MouseEvent<HTMLAnchorElement>) => {
              e.preventDefault();
              navigate(LIST);
            },
          }}
          media={<RepeatIcon />}
          title={tr.transferNo}
          subtitle={`${tr.fromWarehouseName} → ${tr.toWarehouseName} · ${unixDateTime(tr.createdAt, lang)}`}
          actions={{
            others: [{ value: "back", label: t(`${k}moveBack`), icon: <ArrowLeftRightIcon />, onSelect: () => move.open(tr.toWarehouseId) }],
          }}
        />
        <DetailPage.Document
          side={
            <DetailPage.Card title={t(`${k}info`)} data-testid="card-info">
              <FactList items={facts} />
              <chakra.p mt="3" mb="0" textStyle="xs" color="ink.muted">
                {t(`${k}immutable`)}
              </chakra.p>
            </DetailPage.Card>
          }
        >
          <DetailPage.Card title={t(`${k}items`)} count={t(`${k}itemsCount`, { n: tr.lines.length })} data-testid="card-items">
            <DataTable.Root<StockTransferLine, LineCol>
              rows={tr.lines}
              columns={columns}
              rowKey={(l) => l.batchId}
              label={t(`${k}items`)}
              size="sm"
            >
              <DataTable.Table />
            </DataTable.Root>
          </DetailPage.Card>
        </DetailPage.Document>
      </DetailPage.Root>
      {move.dialog}
    </>
  );
}
