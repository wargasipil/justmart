import { Box, chakra, HStack, Progress, Stack, Text, useBreakpointValue } from "@chakra-ui/react";
import { AppShell, type Column, DataTable, EmptyState, icons, PageHeader, QuickFilter, SanSkeleton, SearchInput, StatusBadge } from "@wargasipil/san-ui-kit";
import { ClipboardCheckIcon, TruckIcon, WheatIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router";

import { IngredientFilter, type IngredientRow } from "@gen/inventory_iface/v1/recipe_pb";

import { QueryArea } from "../../../core/app/QueryArea";
import { useAuth } from "../../../core/lib/auth";
import { canManageProducts } from "../../../core/lib/roles";
import { useCategoryRefs } from "../../../core/routes/productDetail/queries";
import { Pager } from "../../../core/routes/suppliers/parts/Pager";
import { barFill, levelOf, packPriceText, stockText, useLangOf } from "./lang";
import { PAGE_SIZE, useIngredientCounts, useIngredients } from "./queries";

// /ingredients (mockup resto_bahan_1): the Bahan baku list on its own menu,
// what needs action first (minus, then at/below its minimum), stock in the
// recipe unit's pack (kg, l) with a bar against the minimum, the latest
// purchase price, how many menu items use it, and the chips Semua / Perlu
// dibeli / Minus / Tidak dipakai menu / Diarsipkan with their counts.
// "Buat PO dari yang hampir habis" opens a new restock order filled from the
// restock suggestion (which reads each ingredient's own minimum).

const CHIPS = [
  { value: "all", filter: IngredientFilter.ALL, count: "all" },
  { value: "toBuy", filter: IngredientFilter.TO_BUY, count: "toBuy" },
  { value: "minus", filter: IngredientFilter.MINUS, count: "minus" },
  { value: "unused", filter: IngredientFilter.UNUSED, count: "unused" },
  { value: "archived", filter: IngredientFilter.ARCHIVED, count: "archived" },
] as const;
type Chip = (typeof CHIPS)[number]["value"];

const LEVEL_COLOR = { minus: "red.fg", low: "orange.fg", ok: "ink" } as const;
const BAR_COLOR = { minus: "red", low: "orange", ok: "green" } as const;

function ListSkeleton() {
  return (
    <Stack gap="4" py="2">
      {Array.from({ length: 6 }, (_, i) => (
        <HStack key={i} gap="3">
          <SanSkeleton shape="line" w="35%" />
          <SanSkeleton shape="line" w="20%" ml="auto" />
          <SanSkeleton shape="line" w="15%" />
        </HStack>
      ))}
    </Stack>
  );
}

export default function IngredientsPage() {
  const { t } = useTranslation();
  const lang = useLangOf();
  const navigate = useNavigate();
  const { user } = useAuth();
  const canManage = canManageProducts(user?.role);
  const phone = useBreakpointValue({ base: true, md: false }, { ssr: false }) ?? false;
  const [params, setParams] = useSearchParams();
  const chip = (CHIPS.find((c) => c.value === params.get("q"))?.value ?? "all") as Chip;
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const k = (s: string, o: Record<string, unknown> = {}) => t(`pack.restaurant.ingredients.${s}`, o);

  useEffect(() => {
    const h = setTimeout(() => {
      setQuery(search.trim());
      setPage(0);
    }, 250);
    return () => clearTimeout(h);
  }, [search]);

  const filter = CHIPS.find((c) => c.value === chip)!.filter;
  const listQ = useIngredients(query, filter, page);
  const counts = useIngredientCounts(query).data;
  const rows = listQ.data?.rows ?? [];
  const cats = useCategoryRefs(useMemo(() => rows.map((r) => r.categoryId), [rows]));

  const unitOf = (r: IngredientRow) => ({ unit: r.unit, packUnit: r.packUnit, packFactor: r.packFactor });
  const stockCell = (r: IngredientRow) => {
    const level = levelOf(r.status);
    return (
      <HStack gap="3" justify="end">
        <Text fontWeight="semibold" color={LEVEL_COLOR[level]} whiteSpace="nowrap">
          {stockText(r.stock, unitOf(r), lang)}
        </Text>
        {!phone && (
          <Progress.Root value={barFill(r.stock, r.minStock) * 100} size="xs" w="20" colorPalette={BAR_COLOR[level]} aria-hidden>
            <Progress.Track>
              <Progress.Range />
            </Progress.Track>
          </Progress.Root>
        )}
      </HStack>
    );
  };
  const statusCell = (r: IngredientRow) => {
    const level = levelOf(r.status);
    if (level === "minus") return <StatusBadge size="sm" status="failed" label={k("status.minus")} />;
    if (level === "low") return <StatusBadge size="sm" status="warning" label={k("status.low")} />;
    return null;
  };
  const columns: Column<IngredientRow>[] = [
    {
      key: "name",
      header: k("col.name"),
      sortable: false,
      card: "title",
      cell: (r) => (
        <Box minW="0">
          <Text fontWeight="semibold" truncate>
            {r.name}
          </Text>
          <Text textStyle="xs" color="ink.muted" truncate>
            {phone
              ? [cats.get(r.categoryId)?.name, r.minStock > 0n ? k("minShort", { qty: stockText(r.minStock, unitOf(r), lang) }) : "", k("usedIn", { count: r.usedIn })]
                  .filter(Boolean)
                  .join(" · ")
              : cats.get(r.categoryId)?.name || r.sku}
          </Text>
        </Box>
      ),
    },
    { key: "stock", header: k("col.stock"), sortable: false, numeric: true, cell: stockCell, card: "badge" },
    ...(phone
      ? []
      : ([
          {
            key: "min",
            header: k("col.min"),
            sortable: false,
            numeric: true,
            cell: (r) => <chakra.span color="ink.muted">{r.minStock > 0n ? stockText(r.minStock, unitOf(r), lang) : "—"}</chakra.span>,
          },
          { key: "price", header: k("col.price"), sortable: false, numeric: true, cell: (r) => packPriceText(r.costNum, r.costDen, unitOf(r), lang) },
          { key: "used", header: k("col.used"), sortable: false, numeric: true, cell: (r) => k("usedIn", { count: r.usedIn }) },
        ] satisfies Column<IngredientRow>[])),
    { key: "status", header: k("col.status"), sortable: false, cell: statusCell, card: "meta" },
  ];

  const add = () => navigate("/products/new?kind=ingredient", { state: { back: "/ingredients", title: k("add") } });

  return (
    <AppShell.Page>
      <PageHeader.Root>
        <PageHeader.Title>
          {k("title")}{" "}
          {counts && (
            <chakra.span textStyle="sm" color="brand.fg" fontWeight="medium" ms="2" aria-hidden>
              {counts.all}
            </chakra.span>
          )}
        </PageHeader.Title>
        <PageHeader.Description>{k("listDescription")}</PageHeader.Description>
        <PageHeader.Actions>
          <AppShell.PageActions
            main={canManage ? { value: "add", label: k("add"), icon: <icons.add />, onSelect: add } : undefined}
            others={[
              {
                value: "po",
                label: k("buyLow"),
                icon: <TruckIcon />,
                onSelect: () => navigate("/purchasing/new?suggest=1"),
              },
              { value: "count", label: k("count"), icon: <ClipboardCheckIcon />, onSelect: () => navigate("/inventory/stocktake") },
            ]}
          />
        </PageHeader.Actions>
      </PageHeader.Root>

      <DataTable.Root<IngredientRow>
        rows={rows}
        columns={columns}
        rowKey={(r) => r.id}
        pageSize={PAGE_SIZE}
        onRowClick={(r) => navigate(`/ingredients/${r.id}`)}
        label={k("title")}
      >
        <DataTable.Toolbar>
          <Box flex={{ base: "1", md: "none" }} minW="0" w={{ base: "auto", md: "72" }}>
            <SearchInput
              size="sm"
              w="full"
              value={search}
              onValueChange={({ value }) => setSearch(value)}
              placeholder={k("search")}
              aria-label={k("search")}
            />
          </Box>
        </DataTable.Toolbar>
        <QuickFilter
          label={k("quick")}
          value={chip}
          onValueChange={({ value }) => {
            setParams(value === "all" ? {} : { q: value }, { replace: true });
            setPage(0);
          }}
          items={CHIPS.map((c) => ({
            value: c.value,
            label: k(`chip.${c.value}`),
            count: counts?.[c.count],
            tone: (c.value === "toBuy" || c.value === "minus") && (counts?.[c.count] ?? 0) > 0 ? ("action" as const) : undefined,
          }))}
        />
        <QueryArea query={listQ} refreshing={listQ.isPlaceholderData} skeleton={<ListSkeleton />}>
          {() => (
            <DataTable.Table
              empty={
                <EmptyState.Root size="sm">
                  <EmptyState.Indicator>
                    <WheatIcon />
                  </EmptyState.Indicator>
                  <EmptyState.Title>{query || chip !== "all" ? k("empty") : k("firstEmpty")}</EmptyState.Title>
                  {!query && chip === "all" && <EmptyState.Description>{k("firstEmptyHint")}</EmptyState.Description>}
                </EmptyState.Root>
              }
            />
          )}
        </QueryArea>
      </DataTable.Root>
      <Pager page={page} pageSize={PAGE_SIZE} total={listQ.data?.total ?? 0} onPageChange={setPage} />
      <Text textStyle="xs" color="ink.muted" mt="3">
        {k("footnote")}
      </Text>
    </AppShell.Page>
  );
}
