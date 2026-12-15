import { chakra, useBreakpointValue } from "@chakra-ui/react";
import { DetailPage, FactList, SummaryTiles } from "@wargasipil/san-ui-kit";
import { useTranslation } from "react-i18next";

import type { SupplierProductRestock, Supplier } from "@gen/inventory_iface/v1/supplier_pb";
import type { PurchaseOrder } from "@gen/purchasing_iface/v1/order_pb";
import type { SupplierBalance } from "@gen/purchasing_iface/v1/payment_pb";

import { dayText, dueOf, money, unixDay, useLang } from "../format";

export interface SummaryPanelProps {
  s: Supplier;
  // bills: its POs with something left to pay (this warehouse).
  bills: readonly PurchaseOrder[];
  balance?: SupplierBalance;
  // lastRestock: the newest restock row and its product's name.
  lastRestock?: { row: SupplierProductRestock; product?: string };
  // loading: the bills or the restocks are still on their way.
  loading?: boolean;
}

// SummaryPanel is the first tab (Detail pages rule 5): what the shop owes
// this supplier (red when a bill is late, amber when one is due soon), its
// open POs, the last restock, then the plain facts with the bank account.
// Phones show the first two tiles.
export function SummaryPanel({ s, bills, balance, lastRestock, loading = false }: SummaryPanelProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const phone = useBreakpointValue({ base: true, md: false }, { ssr: false }) ?? false;
  const owed = bills.reduce((sum, b) => sum + b.outstanding, 0n);
  const dues = bills.map((b) => dueOf(b.dueAt));
  const late = dues.filter((d) => d.state === "late");
  const soon = dues.filter((d) => d.state === "soon");
  const next = dues
    .filter((d) => d.day)
    .sort((a, b) => a.days - b.days)
    .find((d) => d.state !== "late");
  const owedContext =
    bills.length === 0
      ? t("v2.suppliers.tile.owedNone")
      : late.length > 0
        ? t("v2.suppliers.tile.owedLate", { count: bills.length, days: Math.max(...late.map((d) => d.days)) })
        : next
          ? t("v2.suppliers.tile.owedDue", { count: bills.length, date: dayText(next.day, lang) })
          : t("v2.suppliers.tile.owedBills", { count: bills.length });
  const arrived = lastRestock ? unixDay(lastRestock.row.lastArrivedAt) : null;
  const none = "—";
  const account = [s.bankName, s.bankAccountNumber].filter(Boolean).join(" · ");

  return (
    <DetailPage.Panel value="summary">
      <SummaryTiles.Root mb="4">
        <SummaryTiles.Tile
          loading={loading}
          label={t("v2.suppliers.tile.owedOne")}
          value={money(owed, lang)}
          context={owedContext}
          tone={late.length > 0 ? "danger" : soon.length > 0 ? "warning" : undefined}
        />
        <SummaryTiles.Tile
          loading={loading}
          label={t("v2.suppliers.tile.open")}
          value={String(balance?.openPoCount ?? 0)}
          context={t("v2.suppliers.tile.openContext")}
        />
        {!phone && (
          <SummaryTiles.Tile
          loading={loading}
            label={t("inventory.products.lastRestock")}
            value={arrived ? dayText(arrived, lang) : t("v2.suppliers.tile.noRestock")}
            context={lastRestock?.product ?? t("v2.suppliers.tile.noRestockContext")}
          />
        )}
      </SummaryTiles.Root>
      <FactList
        align="start"
        items={[
          { id: "code", label: t("inventory.suppliers.code"), value: <chakra.span fontFamily="mono">{s.code}</chakra.span> },
          { id: "phone", label: t("inventory.suppliers.phone"), value: s.phone || none },
          { id: "email", label: t("inventory.suppliers.email"), value: s.contactEmail || none },
          { id: "address", label: t("inventory.suppliers.address"), value: s.address || none },
          {
            id: "account",
            label: t("inventory.suppliers.bankInfo"),
            value:
              account || s.bankAccountHolder
                ? [account, s.bankAccountHolder && t("v2.suppliers.fact.holder", { name: s.bankAccountHolder })].filter(Boolean).join(" · ")
                : none,
          },
          { id: "added", label: t("v2.suppliers.fact.added"), value: dayText(unixDay(s.createdAt), lang) },
        ]}
      />
    </DetailPage.Panel>
  );
}
