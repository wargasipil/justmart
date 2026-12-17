import { Button, Group, HStack, Input, NativeSelect, Stack, Text } from "@chakra-ui/react";
import { FormDialog, notify } from "@wargasipil/san-ui-kit";
import { useQuery } from "@tanstack/react-query";
import { MinusIcon, PlusIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Batch } from "@gen/inventory_iface/v1/batch_pb";

import { batchClient } from "../../../lib/clients";
import { errorCode } from "../../../lib/errors";
import { serverFieldError } from "../../../lib/formErrors";
import { warehouseCall } from "../../../lib/warehouse";
import { isoText, num, useLang } from "../format";
import { type AdjustDirection, adjustProblem, type AdjustReason, adjustReason, adjustReasons, signedQty } from "../model/adjust";
import { readQty } from "../model/dispose";
import { useAdjustStock } from "../mutations";
import { levelOf } from "./ExpiryBadge";
import { FormField } from "./Fields";

export interface AdjustTarget {
  warehouseId: string;
  warehouseName: string;
  productId: string;
  productName: string;
  unit: string; // the base unit
  // opened on one lot: that lot; else the dialog lists the product's lots
  // in the warehouse, empty ones too (stock found for a lot the system
  // shows as gone).
  batch?: Batch;
}

// AdjustDialog is Koreksi stok: put stock back (found, miscounted) or take
// it away (missing, entered twice) on one lot without a full opname — an
// ADJUSTMENT movement with the reason, in the lot's warehouse. Taking away
// stops at what the lot holds there. Managers only.
export function AdjustDialog({ target, onClose }: { target: AdjustTarget | null; onClose(): void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const adjust = useAdjustStock();
  const [batchId, setBatchId] = useState("");
  const [dir, setDir] = useState<AdjustDirection>("add");
  const [qtyText, setQtyText] = useState("");
  const [reason, setReason] = useState<AdjustReason>("FOUND");
  const [note, setNote] = useState("");
  const [shown, setShown] = useState(false);

  const lots = useQuery({
    queryKey: ["stock", "adjustLots", target?.warehouseId ?? "", target?.productId ?? ""],
    queryFn: async () =>
      (
        await batchClient.searchBatches(
          { productId: target!.productId, warehouseId: target!.warehouseId, onlyInStock: false, limit: 50 },
          warehouseCall(target!.warehouseId),
        )
      ).batches,
    enabled: !!target && !target.batch,
  });

  useEffect(() => {
    if (!target) return;
    setBatchId(target.batch?.id ?? "");
    setDir("add");
    setQtyText("");
    setReason("FOUND");
    setNote("");
    setShown(false);
  }, [target]);
  useEffect(() => {
    if (!target?.batch && !batchId && lots.data?.[0]) setBatchId(lots.data[0].id);
  }, [lots.data, batchId, target]);

  const lot = target?.batch ?? lots.data?.find((b) => b.id === batchId);
  const onHand = lot ? Number(lot.currentQuantity) : 0;
  const qty = readQty(qtyText);
  const problem = adjustProblem(dir, qty, onHand, reason, note);
  const after = qty ? onHand + signedQty(dir, qty) : onHand;
  const label = (r: AdjustReason) => t(`v2.stock.adj.reasons.${r}`);
  const lotText = (b: Batch) =>
    t("v2.stock.adj.lotOption", {
      batch: b.batchNumber || "—",
      expiry: levelOf(b) === "none" ? t("v2.stock.bat.noExpiry") : isoText(b.expiryDate, lang),
      n: num(b.currentQuantity, lang),
      unit: target?.unit ?? "",
    });

  return (
    <FormDialog
      open={target !== null}
      onOpenChange={({ open }) => !open && onClose()}
      title={target ? t("v2.stock.adj.title", { name: target.productName }) : ""}
      description={target ? t("v2.stock.adj.description", { warehouse: target.warehouseName }) : undefined}
      saveLabel={t("v2.stock.adj.save")}
      cancelLabel={t("common.cancel")}
      onSubmit={async () => {
        if (!target || !lot) return false;
        if (problem) {
          setShown(true);
          return false;
        }
        await adjust.mutateAsync({
          warehouseId: target.warehouseId,
          batchId: lot.id,
          qty: signedQty(dir, qty!),
          reason: adjustReason(label(reason), note),
        });
        notify(
          t("v2.stock.adj.done", { name: target.productName }),
          "success",
          t("v2.stock.adj.doneHint", { batch: lot.batchNumber || "—", n: num(after, lang), unit: target.unit }),
        );
        onClose();
      }}
      onError={(e) => notify.failed({ title: t("v2.saveFailed"), description: serverFieldError(e).message, code: errorCode(e), error: e })}
      data-testid="adjust-dialog"
    >
      <Stack gap="4">
        <FormField label={t("v2.stock.adj.lot")} required>
          {target?.batch ? (
            <Text textStyle="sm" py="2">
              {lotText(target.batch)}
            </Text>
          ) : (
            <NativeSelect.Root disabled={!lots.data?.length}>
              <NativeSelect.Field value={batchId} onChange={(e) => setBatchId(e.target.value)} data-testid="adjust-lot">
                {!lots.data?.length && <option value="">{lots.isPending ? t("common.loading") : t("v2.stock.adj.noLots")}</option>}
                {lots.data?.map((b) => (
                  <option key={b.id} value={b.id}>
                    {lotText(b)}
                  </option>
                ))}
              </NativeSelect.Field>
              <NativeSelect.Indicator />
            </NativeSelect.Root>
          )}
        </FormField>
        <FormField label={t("v2.stock.adj.direction")} required>
          <Group attached w="full">
            {(["add", "remove"] as const).map((d) => (
              <Button
                key={d}
                flex="1"
                variant={dir === d ? "solid" : "outline"}
                colorPalette={dir === d ? (d === "add" ? "green" : "red") : "gray"}
                onClick={() => {
                  setDir(d);
                  // the first reason that fits the direction
                  if (d === "remove" && reason === "FOUND") setReason("MISCOUNT");
                  if (d === "add" && reason === "MISCOUNT") setReason("FOUND");
                }}
                aria-pressed={dir === d}
                data-testid={`adjust-${d}`}
              >
                {d === "add" ? <PlusIcon /> : <MinusIcon />}
                {t(`v2.stock.adj.${d}`)}
              </Button>
            ))}
          </Group>
        </FormField>
        <FormField
          label={t("v2.stock.adj.qty", { unit: target?.unit ?? "" })}
          required
          error={shown && problem?.qty ? t(`v2.stock.adj.qty_${problem.qty}`, { n: num(onHand, lang), unit: target?.unit ?? "" }) : undefined}
          hint={lot ? t("v2.stock.adj.preview", { from: num(onHand, lang), to: num(after, lang), unit: target?.unit ?? "" }) : undefined}
        >
          <Input inputMode="numeric" value={qtyText} onChange={(e) => setQtyText(e.target.value.replace(/\D/g, ""))} data-testid="adjust-qty" />
        </FormField>
        <HStack gap="4" align="start" flexWrap={{ base: "wrap", md: "nowrap" }}>
          <FormField label={t("v2.stock.adj.reason")} required>
            <NativeSelect.Root>
              <NativeSelect.Field value={reason} onChange={(e) => setReason(e.target.value as AdjustReason)} data-testid="adjust-reason">
                {adjustReasons.map((r) => (
                  <option key={r} value={r}>
                    {label(r)}
                  </option>
                ))}
              </NativeSelect.Field>
              <NativeSelect.Indicator />
            </NativeSelect.Root>
          </FormField>
          <FormField label={t("v2.stock.adj.note")} required={reason === "OTHER"} error={shown && problem?.note ? t("v2.stock.adj.noteRequired") : undefined}>
            <Input value={note} onChange={(e) => setNote(e.target.value)} data-testid="adjust-note" />
          </FormField>
        </HStack>
      </Stack>
    </FormDialog>
  );
}
