import { Badge, chakra, HStack, Stack } from "@chakra-ui/react";
import { StatusBadge } from "@wargasipil/san-ui-kit";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import type { Warehouse } from "@gen/warehouse_iface/v1/warehouse_pb";

import { WarehouseMark } from "../../transfers/parts/WarehouseSelect";
import { attentionOf, attentionText, type Stats } from "../model";

// MainBadge marks the main warehouse in the brand's soft colour.
export function MainBadge() {
  const { t } = useTranslation();
  return (
    <Badge size="sm" colorPalette="brand" variant="subtle" flexShrink={0} data-testid="main-badge">
      {t("v2.warehouses.main")}
    </Badge>
  );
}

// WarehouseName leads a row and a card (the kit example's WarehouseName): the
// icon, the name with "Utama" / "Diarsipkan", the code and address under it.
export function WarehouseName({ w, lines }: { w: Warehouse; lines: readonly ReactNode[] }) {
  const { t } = useTranslation();
  return (
    <chakra.span display="flex" alignItems="center" gap="3" minW="0">
      <WarehouseMark main={w.isDefault} />
      <Stack as="span" gap="0" minW="0">
        <chakra.span display="flex" alignItems="center" gap="2" minW="0">
          <chakra.span color="ink" fontWeight="medium" truncate>
            {w.name}
          </chakra.span>
          {w.isDefault && <MainBadge />}
          {!w.active && (
            <Badge size="sm" variant="subtle" flexShrink={0}>
              {t("v2.warehouses.archived")}
            </Badge>
          )}
        </chakra.span>
        {lines.map((line, i) => (
          <chakra.span key={i} textStyle="xs" color="ink.muted" truncate>
            {line}
          </chakra.span>
        ))}
      </Stack>
    </chakra.span>
  );
}

// lineOf is the line under a warehouse's name: its code and address.
export const lineOf = (w: Warehouse) => [w.code, w.address].filter(Boolean).join(" · ");

// AttentionCell says what in a warehouse needs action (model.attentionOf):
// red with expired lots, amber with low stock or lots expiring soon, else a
// quiet "Stok aman". Nothing while the figures load.
export function AttentionCell({ stats }: { stats?: Stats }) {
  const { t } = useTranslation();
  if (!stats) return <chakra.span color="ink.muted">—</chakra.span>;
  const a = attentionOf(stats);
  const label = attentionText(a, (key, n) => t(`v2.warehouses.attn.${key}`, { n }));
  const status = a.level === "danger" ? "failed" : a.level === "warning" ? "warning" : "passed";
  return (
    <HStack as="span" gap="2">
      <StatusBadge status={status} size="sm" label={label} />
    </HStack>
  );
}
