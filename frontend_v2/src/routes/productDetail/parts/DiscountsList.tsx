import { chakra, HStack } from "@chakra-ui/react";
import { type Column, StatusBadge } from "@wargasipil/san-ui-kit";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { ProductDiscount } from "@gen/inventory_iface/v1/product_discount_pb";
import type { Product } from "@gen/inventory_iface/v1/product_pb";

import { discountText } from "../format";
import { useDeleteDiscount } from "../mutations";
import { useDiscounts } from "../queries";
import { DiscountDialog, modeLabelKey } from "./DiscountDialog";
import { AddButton } from "./PriceLists";
import { RowActions } from "./RowActions";
import { ServerTable } from "./ServerTable";

// The Discounts tab (old ProductDiscountTab): the product's automatic
// discount rules. Every role reads them (they explain a POS price); add /
// edit / delete only for managers.
export function DiscountsList({ product: p, canManage }: { product: Product; canManage: boolean }) {
  const { t } = useTranslation();
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<ProductDiscount | "new" | null>(null);
  const del = useDeleteDiscount();
  const today = new Date().toLocaleDateString("sv-SE"); // YYYY-MM-DD, local
  const mode = (d: ProductDiscount) => t(modeLabelKey(d));
  const columns: Column<ProductDiscount>[] = [
    { key: "mode", header: t("productDiscounts.mode"), value: mode, card: "title" },
    {
      key: "value",
      header: t("productDiscounts.value"),
      value: (d) => d.value,
      cell: (d) => discountText(d.discountType, d.value) || "—",
      numeric: true,
    },
    {
      key: "rule",
      header: t("productDiscounts.rule"),
      value: (d) => d.minQty,
      cell: (d) =>
        d.minQty > 0 && d.minQtyUnitName
          ? t("productDiscounts.minQtyRuleUnit", { count: d.minQty, unit: d.minQtyUnitName })
          : d.minQty > 1
            ? t("productDiscounts.minQtyRule", { count: d.minQty })
            : t("productDiscounts.noRule"),
    },
    {
      key: "expires",
      header: t("productDiscounts.expiresAt"),
      value: (d) => d.expiresAt,
      cell: (d) =>
        !d.expiresAt ? (
          t("productDiscounts.noExpiry")
        ) : (
          <chakra.span display="inline-flex" gap="2" alignItems="center">
            {d.expiresAt}
            {d.expiresAt < today && <StatusBadge status="failed" size="sm" label={t("productDiscounts.expired")} />}
          </chakra.span>
        ),
    },
    ...(canManage
      ? [
          {
            key: "actions",
            header: t("common.actions"),
            cell: (d: ProductDiscount) => (
              <RowActions
                editLabel={t("productDiscounts.editAction", { mode: mode(d) })}
                deleteLabel={t("productDiscounts.deleteAction", { mode: mode(d) })}
                onEdit={() => setEditing(d)}
                confirmTitle={t("productDiscounts.deleteTitle")}
                confirmBody={t("productDiscounts.deleteBody")}
                onDelete={() => del.mutateAsync(d.id)}
                deletedText={t("v2.productDetail.discounts.deleted")}
              />
            ),
          },
        ]
      : []),
  ];
  return (
    <>
      {canManage && (
        <HStack justify="flex-end" mb="3">
          <AddButton label={t("productDiscounts.add")} onClick={() => setEditing("new")} />
        </HStack>
      )}
      <ServerTable
        query={useDiscounts(p.id, page)}
        columns={columns}
        rowKey={(d) => d.id}
        label={t("productDiscounts.section")}
        page={page}
        onPageChange={setPage}
        empty={t("productDiscounts.empty")}
      />
      {canManage && <DiscountDialog product={p} editing={editing} onClose={() => setEditing(null)} />}
    </>
  );
}
