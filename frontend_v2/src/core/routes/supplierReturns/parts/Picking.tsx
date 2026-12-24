import { Box, Button, chakra, HStack, Text } from "@chakra-ui/react";
import { useDataTable } from "@wargasipil/san-ui-kit";
import { Trash2Icon, Undo2Icon } from "lucide-react";
import { type PointerEvent, useCallback, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import type { Batch } from "@gen/inventory_iface/v1/batch_pb";

import { applyTableSelection, type Picked, selectionKeys } from "../../products/model/selection";
import { supplierOf } from "../model";
import type { PickedLot } from "../queries";
import { K } from "../words";

// Picking lots for a supplier return (S6, card RT2): the Batch page and a
// product's Batch tab get checkboxes (on phones a long press starts picking),
// a bulk bar "N batch dipilih · semua dari <pemasok>" with Batal pilih,
// Musnahkan (one lot) and Retur ke pemasok (grey with a hint when the lots
// come from two suppliers), kept across pages like the products' labels.

export interface PickRow {
  b: Batch;
  product: string;
  sku: string;
  supplier: string;
}

const NONE: Picked<PickRow> = new Map();
export const pickKey = (r: PickRow) => r.b.id;

export const NEW_PATH = "/supplier-returns/new";

// returnPath: the form's address for some lots (their ids stay in the URL so
// a reload finds them again).
export const returnPath = (ids: readonly string[], warehouseId: string) =>
  `${NEW_PATH}?${new URLSearchParams({ batches: ids.join(","), ...(warehouseId ? { wh: warehouseId } : {}) }).toString()}`;

export function lotOf(r: PickRow): PickedLot {
  return { batch: r.b, productName: r.product, sku: r.sku };
}

export function usePicking(warehouseId: string, startPicking = false) {
  const navigate = useNavigate();
  const [picked, setPicked] = useState<Picked<PickRow>>(NONE);
  const [picking, setPicking] = useState(startPicking);
  const keys = useMemo(() => selectionKeys(picked), [picked]);
  const rows = useMemo(() => [...picked.values()], [picked]);
  const clear = useCallback(() => {
    setPicked(NONE);
    setPicking(false);
  }, []);
  const toggle = useCallback((r: PickRow) => {
    setPicked((cur) => {
      const next = new Map(cur);
      if (next.has(r.b.id)) next.delete(r.b.id);
      else next.set(r.b.id, r);
      return next;
    });
  }, []);
  const onTable = useCallback((pageRows: readonly PickRow[], sel: readonly (string | number)[]) => {
    setPicked((cur) => applyTableSelection(cur, pageRows, pickKey, sel));
  }, []);
  const startReturn = useCallback(
    (list: readonly PickRow[]) =>
      navigate(
        returnPath(
          list.map((r) => r.b.id),
          warehouseId,
        ),
        { state: { lots: list.map(lotOf) } },
      ),
    [navigate, warehouseId],
  );
  return {
    picked,
    keys,
    rows,
    picking,
    setPicking,
    clear,
    toggle,
    onTable,
    startReturn,
  };
}

// useLongPress: on a phone a press of half a second on a card starts picking
// with that card; the click that follows the press is swallowed.
export function useLongPress(onLong: (key: string) => void) {
  const timer = useRef<number | undefined>(undefined);
  const fired = useRef(false);
  const start = (e: PointerEvent<HTMLElement>) => {
    fired.current = false;
    const card = (e.target as HTMLElement).closest("[data-testid=data-card]");
    const key = card?.querySelector<HTMLElement>("[data-pick-key]")?.dataset.pickKey;
    if (!key) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      fired.current = true;
      onLong(key);
    }, 500);
  };
  const stop = () => window.clearTimeout(timer.current);
  return {
    handlers: {
      onPointerDown: start,
      onPointerUp: stop,
      onPointerLeave: stop,
      onPointerCancel: stop,
      onContextMenu: (e: { preventDefault(): void }) => e.preventDefault(),
    },
    // consume tells a row click it was the end of a long press.
    consume: () => {
      const was = fired.current;
      fired.current = false;
      return was;
    },
  };
}

export interface PickBarProps {
  rows: readonly PickRow[];
  onClear(): void;
  onReturn(): void;
  onDispose?(): void;
  place: "table" | "cards";
}

// PickBar sits inside DataTable.Root: a row above the table on desktop, the
// kit's sticky bottom bar on phones.
export function PickBar({ rows, onClear, onReturn, onDispose, place }: PickBarProps) {
  const { t } = useTranslation();
  const { styles, view } = useDataTable();
  if (rows.length === 0 || view !== place) return null;
  const sup = supplierOf(rows.map((r) => ({ supplierId: r.b.supplierId })));
  const supplierName = sup.kind === "one" ? (rows.find((r) => r.b.supplierId === sup.supplierId)?.supplier ?? "") : "";
  const who =
    sup.kind === "many"
      ? t(`${K}pick.manySuppliers`, { count: sup.count })
      : sup.kind === "one"
        ? t(`${K}pick.oneSupplier`, { name: supplierName || "…" })
        : t(`${K}pick.noSupplier`);
  const mixed = sup.kind === "many";
  const hint = mixed ? t(`${K}pick.mixedHint`, { count: sup.kind === "many" ? sup.count : 0 }) : undefined;
  const one = rows.length === 1;
  const ret = (
    <Button size="sm" colorPalette="brand" onClick={onReturn} disabled={mixed} title={hint} data-testid="pick-return">
      <Undo2Icon />
      {t(`${K}pick.return`)}
    </Button>
  );
  const dispose = onDispose && (
    <Button
      size="sm"
      variant="outline"
      onClick={onDispose}
      disabled={!one}
      title={one ? undefined : t(`${K}pick.disposeOne`)}
      data-testid="pick-dispose"
    >
      <Trash2Icon />
      {t(`${K}pick.dispose`)}
    </Button>
  );
  if (place === "cards") {
    return (
      <chakra.div css={styles.bulkBar} flexDirection="column" alignItems="stretch" gap="2" data-testid="pick-bar">
        <HStack justify="space-between">
          <Text textStyle="xs" color="ink.muted" data-testid="pick-count">
            {t(`${K}pick.selected`, { count: rows.length })} · {who}
          </Text>
          <Button size="xs" variant="ghost" onClick={onClear}>
            {t(`${K}pick.cancel`)}
          </Button>
        </HStack>
        {hint && (
          <Text textStyle="xs" color="orange.fg" data-testid="pick-hint">
            {hint}
          </Text>
        )}
        <HStack gap="2" css={{ "& > button": { flex: "1" } }}>
          {dispose}
          {ret}
        </HStack>
      </chakra.div>
    );
  }
  return (
    <Box data-testid="pick-bar">
      <HStack gap="2" wrap="wrap" bg="gray.900" color="white" _dark={{ bg: "gray.800" }} rounded="md" px="3" py="2">
        <Text textStyle="sm" fontWeight="semibold" data-testid="pick-count">
          {t(`${K}pick.selected`, { count: rows.length })}
        </Text>
        <Text textStyle="xs" color="gray.300">
          · {who}
        </Text>
        <HStack gap="2" ms="auto">
          <Button
            size="sm"
            variant="outline"
            color="white"
            borderColor="gray.600"
            _hover={{ bg: "gray.700" }}
            onClick={onClear}
            data-testid="pick-clear"
          >
            {t(`${K}pick.clear`)}
          </Button>
          {dispose && (
            <Box
              css={{
                "& button": {
                  color: "white",
                  borderColor: "var(--chakra-colors-gray-600)",
                  bg: "transparent",
                },
              }}
            >
              {dispose}
            </Box>
          )}
          {ret}
        </HStack>
      </HStack>
      {hint && (
        <Text textStyle="xs" color="orange.fg" mt="1" data-testid="pick-hint">
          {hint}
        </Text>
      )}
    </Box>
  );
}

// HeldChip: the dashed chip of a lot with goods on a Disiapkan return.
export function HeldChip({ b, text }: { b: Pick<Batch, "heldQty" | "heldReturnNos">; text: string }) {
  const { t } = useTranslation();
  if (!b.heldQty || b.heldQty <= 0n) return null;
  return (
    <chakra.span
      display="inline-flex"
      alignItems="center"
      gap="1"
      mt="1"
      px="1.5"
      py="0.5"
      borderWidth="1px"
      borderStyle="dashed"
      borderColor="border.emphasized"
      rounded="sm"
      textStyle="xs"
      color="ink.muted"
      fontWeight="normal"
      data-testid="held-chip"
    >
      <Undo2Icon size={12} />
      {t(`${K}held`, { qty: text, no: b.heldReturnNos.join(", ") })}
    </chakra.span>
  );
}
