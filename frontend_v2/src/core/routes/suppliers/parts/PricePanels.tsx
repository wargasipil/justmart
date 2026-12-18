import { Button, chakra } from "@chakra-ui/react";
import { type Column, DataTable, DetailPage, EmptyState, type Lang, SearchInput } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";
import { HandshakeIcon, PackageIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import type { PriceAgreement } from "@gen/inventory_iface/v1/price_agreement_pb";
import type { ProductRef } from "@gen/inventory_iface/v1/product_pb";
import type { Supplier, SupplierProductRestock } from "@gen/inventory_iface/v1/supplier_pb";

import { QueryArea } from "../../../app/QueryArea";
import { dayText, isoDay, money, PAGE_SIZE, unixDay, useLang } from "../format";
import { useProductRefs, useSupplierAgreements, useSupplierRestocks } from "../queries";
import { NameCell } from "./NameCell";
import { Pager } from "./Pager";
import { TableSkeleton } from "./Skeletons";

type Refs = Map<string, ProductRef> | undefined;
const num = (node: string) => (
  <chakra.span whiteSpace="nowrap" fontVariantNumeric="tabular-nums">
    {node}
  </chakra.span>
);
const product = (refs: Refs, id: string) => {
  const p = refs?.get(id);
  return <NameCell name={p?.name ?? "—"} lines={p?.sku ? [p.sku] : []} />;
};

// discountText: PERCENT is basis points, FIXED whole rupiah (old frontend's
// formatDiscount), with "/item" when it applied to each item.
function discountText(r: SupplierProductRestock, lang: Lang, t: TFunction): string {
  if (r.lastDiscountValue <= 0n) return "—";
  const v = r.lastDiscountType === "PERCENT" ? `${Number(r.lastDiscountValue) / 100}%` : money(r.lastDiscountValue, lang);
  return r.lastDiscountPerItem ? `${v} ${t("purchasing.perItemSuffix")}` : v;
}

type RestockColumn = "product" | "price" | "qty" | "discount" | "arrived";

function restockColumns(t: TFunction, lang: Lang, refs: Refs): Column<SupplierProductRestock, RestockColumn>[] {
  return [
    { key: "product", header: t("inventory.suppliers.restockProduct"), cell: (r) => product(refs, r.productId), sortable: false, card: "title" },
    { key: "price", header: t("inventory.products.lastRestockPrice"), cell: (r) => num(money(r.lastPrice, lang)), numeric: true, sortable: false, card: "badge" },
    { key: "qty", header: t("inventory.products.lastRestockQty"), cell: (r) => num(r.lastQty.toString()), numeric: true, sortable: false },
    { key: "discount", header: t("inventory.products.lastRestockDiscount"), cell: (r) => discountText(r, lang, t), numeric: true, sortable: false },
    { key: "arrived", header: t("inventory.products.lastRestockArrived"), cell: (r) => dayText(unixDay(r.lastArrivedAt), lang), sortable: false },
  ];
}

// PricesPanel is the Products & prices tab: each product this supplier
// delivered to this warehouse with its last restock price, quantity and
// discount (ListSupplierRestocks), newest first, searched and paged by the
// server; the search box sits beside the tab's title.
export function PricesPanel({ s }: { s: Supplier }) {
  const { t } = useTranslation();
  const lang = useLang();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  useEffect(() => {
    const h = setTimeout(() => {
      setQuery(search.trim());
      setPage(0);
    }, 250);
    return () => clearTimeout(h);
  }, [search]);
  const q = useSupplierRestocks(s.id, query, page);
  const refs = useProductRefs(useMemo(() => (q.data?.rows ?? []).map((r) => r.productId), [q.data]));
  const columns = useMemo(() => restockColumns(t, lang, refs.data), [t, lang, refs.data]);
  return (
    <DetailPage.Panel
      value="prices"
      actions={
        <SearchInput
          size="sm"
          w={{ base: "full", md: "60" }}
          value={search}
          onValueChange={({ value }) => setSearch(value)}
          placeholder={t("inventory.suppliers.restockSearchPlaceholder")}
          aria-label={t("inventory.suppliers.restockSearchPlaceholder")}
        />
      }
    >
      <QueryArea query={q} refreshing={q.isPlaceholderData} skeleton={<TableSkeleton picture={false} />}>
        {(data) => (
          <>
            <DataTable.Root<SupplierProductRestock, RestockColumn>
              rows={data.rows}
              columns={columns}
              rowKey={(r) => r.productId}
              pageSize={PAGE_SIZE}
              label={t("v2.suppliers.prices.label", { name: s.name })}
              size="sm"
            >
              <DataTable.Table
                empty={
                  <EmptyState.Root size="sm">
                    <EmptyState.Indicator>
                      <PackageIcon />
                    </EmptyState.Indicator>
                    <EmptyState.Title>{query ? t("common.noResults") : t("inventory.suppliers.restockEmpty")}</EmptyState.Title>
                    <EmptyState.Description>{t("v2.suppliers.prices.emptyHint")}</EmptyState.Description>
                  </EmptyState.Root>
                }
              />
            </DataTable.Root>
            <Pager page={page} pageSize={PAGE_SIZE} total={data.total} onPageChange={setPage} />
          </>
        )}
      </QueryArea>
    </DetailPage.Panel>
  );
}

type AgreementColumn = "product" | "unit" | "price" | "valid";

function agreementColumns(t: TFunction, lang: Lang, refs: Refs): Column<PriceAgreement, AgreementColumn>[] {
  const valid = (a: PriceAgreement) =>
    a.validFrom || a.validUntil
      ? `${a.validFrom ? dayText(isoDay(a.validFrom), lang) : "…"} – ${a.validUntil ? dayText(isoDay(a.validUntil), lang) : "…"}`
      : "—";
  return [
    { key: "product", header: t("inventory.priceAgreements.product"), cell: (a) => product(refs, a.productId), sortable: false, card: "title" },
    { key: "unit", header: t("inventory.priceAgreements.unit"), cell: (a) => a.unitName || "—", sortable: false },
    {
      key: "price",
      header: t("inventory.priceAgreements.price"),
      cell: (a) => num(`${money(a.price, lang)} / ${a.unitName || "?"}`),
      numeric: true,
      sortable: false,
      card: "badge",
    },
    { key: "valid", header: t("inventory.priceAgreements.valid"), cell: valid, sortable: false },
  ];
}

// AgreementsPanel lists the prices agreed with this supplier, read only;
// they are added and changed on the price agreements page (its link sits
// beside the tab's title).
export function AgreementsPanel({ s }: { s: Supplier }) {
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const [page, setPage] = useState(0);
  const q = useSupplierAgreements(s.id, page);
  const refs = useProductRefs(useMemo(() => (q.data?.rows ?? []).map((a) => a.productId), [q.data]));
  const columns = useMemo(() => agreementColumns(t, lang, refs.data), [t, lang, refs.data]);
  return (
    <DetailPage.Panel
      value="agreements"
      actions={
        <Button size="sm" variant="outline" onClick={() => navigate(`/inventory/price-agreements?supplier=${s.id}`)} data-testid="manage-agreements">
          <HandshakeIcon />
          {t("v2.suppliers.agreements.manage")}
        </Button>
      }
    >
      <QueryArea query={q} refreshing={q.isPlaceholderData} skeleton={<TableSkeleton picture={false} rows={3} />}>
        {(data) => (
          <>
            <DataTable.Root<PriceAgreement, AgreementColumn>
              rows={data.rows}
              columns={columns}
              rowKey={(a) => a.id}
              pageSize={PAGE_SIZE}
              label={t("inventory.priceAgreements.supplierSection")}
              size="sm"
            >
              <DataTable.Table
                empty={
                  <EmptyState.Root size="sm">
                    <EmptyState.Indicator>
                      <HandshakeIcon />
                    </EmptyState.Indicator>
                    <EmptyState.Title>{t("inventory.priceAgreements.empty")}</EmptyState.Title>
                  </EmptyState.Root>
                }
              />
            </DataTable.Root>
            <Pager page={page} pageSize={PAGE_SIZE} total={data.total} onPageChange={setPage} />
          </>
        )}
      </QueryArea>
    </DetailPage.Panel>
  );
}
