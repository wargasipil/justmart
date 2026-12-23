import { Button, Checkbox, chakra, IconButton, Menu, Portal, Stack, useBreakpointValue } from "@chakra-ui/react";
import {
  AppShell,
  type Column,
  DataTable,
  EmptyState,
  formatShortDate,
  fromIsoDate,
  icons,
  PageHeader,
  SanSkeleton,
  SearchInput,
  StatusBadge,
  SummaryTiles,
} from "@wargasipil/san-ui-kit";
import { ArchiveXIcon, LandmarkIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import type { FixedAsset } from "@gen/finance_iface/v1/finance_pb";

import { QueryArea } from "../../app/QueryArea";
import { useCanWrite } from "../cashBank/access";
import { money, useLang } from "../cashBank/format";
import { ServerPager } from "../cashBank/parts/ServerPager";
import { AssetDialog } from "./parts/AssetDialog";
import { DisposeDialog } from "./parts/DisposeDialog";
import { PAGE_SIZE, useFixedAssets } from "./queries";

const K = "v2.fixedAssets.";

type AssetColumn = "name" | "category" | "date" | "cost" | "monthly" | "accumulated" | "book" | "status" | "actions";

type Dialog = { kind: "add"; n: number } | { kind: "edit" | "dispose"; asset: FixedAsset; n: number } | null;

const num = (v: bigint, lang: "id" | "en") => (
  <chakra.span whiteSpace="nowrap" fontVariantNumeric="tabular-nums">
    {money(v, lang)}
  </chakra.span>
);

// FixedAssetsPage is "Aset tetap" (/reports/fixed-assets, OWNER +
// PHARMACIST): the register of equipment, vehicles and buildings. Tiles:
// total cost and total book value (the server's totals of the same filter);
// the toolbar: server search (name / group) and "Tampilkan yang dilepas";
// the server-paged table: name, group, purchase date, cost, monthly
// depreciation, accumulated, book value, status. The owner adds an asset
// ("Tambah aset") and, per row, edits its terms (Ubah) or disposes of it
// (Lepas aset, in red, asks first). Admin reads. On phones: cards.
export default function FixedAssetsPage() {
  const { t } = useTranslation();
  const lang = useLang();
  // Nine columns do not fit a 1280 px laptop next to the sidebar: the row menu (Ubah / Lepas aset)
  // was pushed off the right edge. Below 2xl the group rides under the name instead (as on phones).
  const wide = useBreakpointValue({ base: false, "2xl": true }, { ssr: false }) ?? false;
  const canWrite = useCanWrite();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [includeDisposed, setIncludeDisposed] = useState(false);
  const [page, setPage] = useState(0);
  const [dialog, setDialog] = useState<Dialog>(null);
  const n = (dialog?.n ?? 0) + 1;

  // The search box drives the request 250 ms after the last key.
  useEffect(() => {
    const h = setTimeout(() => {
      setQuery(search.trim());
      setPage(0);
    }, 250);
    return () => clearTimeout(h);
  }, [search]);

  const listQ = useFixedAssets({ page, query, includeDisposed });
  const add = () => setDialog({ kind: "add", n });

  const columns = useMemo<Column<FixedAsset, AssetColumn>[]>(() => {
    const status = (a: FixedAsset) => {
      const d = fromIsoDate(a.disposedDate);
      return a.disposedDate ? (
        <StatusBadge status="pending" label={t(`${K}status.disposed`, { date: d ? formatShortDate(d, lang) : a.disposedDate })} />
      ) : (
        <StatusBadge status="passed" label={t(`${K}status.inUse`)} />
      );
    };
    const nameCell = (a: FixedAsset) => (
      <Stack gap="0">
        <chakra.span fontWeight="medium">{a.name}</chakra.span>
        <chakra.span textStyle="xs" color="ink.muted">
          {[wide ? "" : a.category, t(`${K}lifeText`, { months: a.usefulLifeMonths })].filter(Boolean).join(" · ")}
        </chakra.span>
      </Stack>
    );
    const dateCell = (a: FixedAsset) => {
      const d = fromIsoDate(a.purchaseDate);
      return <chakra.span whiteSpace="nowrap">{d ? formatShortDate(d, lang) : a.purchaseDate}</chakra.span>;
    };
    const cols: Column<FixedAsset, AssetColumn>[] = [
      { key: "name", header: t(`${K}col.name`), cell: nameCell, card: "title" },
      ...(wide ? [{ key: "category" as const, header: t(`${K}col.category`), cell: (a: FixedAsset) => a.category || "—", card: "hidden" as const }] : []),
      { key: "date", header: t(`${K}col.date`), cell: dateCell, card: "meta" },
      { key: "cost", header: t(`${K}col.cost`), cell: (a) => num(a.cost, lang), numeric: true, card: "meta" },
      { key: "monthly", header: t(`${K}col.monthly`), cell: (a) => num(a.monthlyDepreciation, lang), numeric: true, card: "meta" },
      { key: "accumulated", header: t(`${K}col.accumulated`), cell: (a) => num(a.accumulatedDepreciation, lang), numeric: true, card: "meta" },
      { key: "book", header: t(`${K}col.book`), cell: (a) => <chakra.strong>{num(a.bookValue, lang)}</chakra.strong>, numeric: true, card: "badge" },
      { key: "status", header: t(`${K}col.status`), cell: status, card: "meta" },
    ];
    if (canWrite)
      cols.push({
        key: "actions",
        header: "",
        cell: (a) => (a.disposedDate ? null : <RowMenu asset={a} onEdit={() => setDialog({ kind: "edit", asset: a, n })} onDispose={() => setDialog({ kind: "dispose", asset: a, n })} />),
        width: "3.5rem",
        card: "badge",
      });
    // One server page in the table: the columns do not sort (the server
    // lists the newest purchase first).
    return cols.map((c) => ({ ...c, sortable: false }));
  }, [t, lang, wide, canWrite, n]);

  const close = ({ open }: { open: boolean }) => !open && setDialog(null);

  return (
    <AppShell.Page>
      <PageHeader.Root>
        <PageHeader.Title>{t(`${K}title`)}</PageHeader.Title>
        <PageHeader.Description>{t(`${K}description`)}</PageHeader.Description>
        <PageHeader.Actions>
          <AppShell.PageActions main={canWrite ? { value: "add", label: t(`${K}add`), icon: <icons.add />, onSelect: add } : undefined} />
        </PageHeader.Actions>
      </PageHeader.Root>

      <QueryArea query={listQ} skeleton={<SanSkeleton shape="block" h="24" mb="5" />}>
        {(data) => (
          <SummaryTiles.Root mb="5" aria-label={t(`${K}tile.label`)}>
            <SummaryTiles.Tile label={t(`${K}tile.cost`)} value={money(data.totalCost, lang)} context={t(`${K}tile.costContext`, { count: data.total })} />
            <SummaryTiles.Tile label={t(`${K}tile.book`)} value={money(data.totalBookValue, lang)} context={t(`${K}tile.bookContext`)} />
          </SummaryTiles.Root>
        )}
      </QueryArea>

      <DataTable.Root<FixedAsset, AssetColumn>
        rows={listQ.data?.assets ?? []}
        columns={columns}
        rowKey={(a) => a.id}
        pageSize={PAGE_SIZE}
        label={t(`${K}tableLabel`)}
      >
        <DataTable.Toolbar>
          <SearchInput
            size="sm"
            w={{ base: "full", md: "72" }}
            value={search}
            onValueChange={({ value }) => setSearch(value)}
            placeholder={t(`${K}search`)}
            aria-label={t(`${K}search`)}
          />
          <Checkbox.Root
            colorPalette="brand"
            size="sm"
            checked={includeDisposed}
            onCheckedChange={(e) => {
              setIncludeDisposed(e.checked === true);
              setPage(0);
            }}
          >
            <Checkbox.HiddenInput />
            <Checkbox.Control />
            <Checkbox.Label>{t(`${K}showDisposed`)}</Checkbox.Label>
          </Checkbox.Root>
        </DataTable.Toolbar>
        <QueryArea
          query={listQ}
          refreshing={listQ.isPlaceholderData}
          skeleton={
            <Stack gap="3">
              {Array.from({ length: 6 }, (_, i) => (
                <SanSkeleton key={i} shape="line" h="10" />
              ))}
            </Stack>
          }
        >
          {() => (
            <DataTable.Table
              empty={
                <EmptyState.Root size="md">
                  <EmptyState.Indicator>
                    <LandmarkIcon />
                  </EmptyState.Indicator>
                  <EmptyState.Title>{query ? t(`${K}noResults`) : t(`${K}empty`)}</EmptyState.Title>
                  {!query && <EmptyState.Description>{t(`${K}emptyHint`)}</EmptyState.Description>}
                  {!query && canWrite && (
                    <EmptyState.Actions>
                      <Button colorPalette="brand" onClick={add}>
                        <icons.add />
                        {t(`${K}add`)}
                      </Button>
                    </EmptyState.Actions>
                  )}
                </EmptyState.Root>
              }
            />
          )}
        </QueryArea>
      </DataTable.Root>
      <ServerPager page={page + 1} pageSize={PAGE_SIZE} total={listQ.data?.total ?? 0} onPageChange={(p) => setPage(p - 1)} />

      {dialog?.kind === "add" && <AssetDialog key={`add-${dialog.n}`} open onOpenChange={close} />}
      {dialog?.kind === "edit" && <AssetDialog key={`edit-${dialog.n}`} open onOpenChange={close} asset={dialog.asset} />}
      {dialog?.kind === "dispose" && <DisposeDialog key={`dispose-${dialog.n}`} open onOpenChange={close} asset={dialog.asset} />}
    </AppShell.Page>
  );
}

// RowMenu is the "..." at the end of a row (the owner, assets still in use):
// Ubah, then Lepas aset in red under a divider. A click on it does not open
// the row.
function RowMenu({ asset, onEdit, onDispose }: { asset: FixedAsset; onEdit(): void; onDispose(): void }) {
  const { t } = useTranslation();
  return (
    <Menu.Root positioning={{ placement: "bottom-end" }}>
      <Menu.Trigger asChild>
        <IconButton
          variant="ghost"
          size="sm"
          color="brand.fg"
          aria-label={t(`${K}row.menu`, { name: asset.name })}
          onClick={(e) => e.stopPropagation()}
        >
          <icons.more />
        </IconButton>
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner>
          <Menu.Content minW="44" onClick={(e) => e.stopPropagation()}>
            <Menu.Item value="edit" onSelect={onEdit}>
              <icons.edit />
              {t(`${K}row.edit`)}
            </Menu.Item>
            <Menu.Separator />
            <Menu.Item value="dispose" color="red.fg" onSelect={onDispose}>
              <ArchiveXIcon />
              {t(`${K}row.dispose`)}
            </Menu.Item>
          </Menu.Content>
        </Menu.Positioner>
      </Portal>
    </Menu.Root>
  );
}
