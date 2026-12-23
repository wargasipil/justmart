import { Input, Stack } from "@chakra-ui/react";
import { FormDialog } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Batch } from "@gen/inventory_iface/v1/batch_pb";

import { errorCode } from "../../../lib/errors";
import { serverFieldError } from "../../../lib/formErrors";
import { num, useLang } from "../format";
import { disposeProblem, readQty } from "../model/dispose";
import { useWriteOff } from "../mutations";
import { levelOf } from "./ExpiryBadge";
import { FormField, KindSelect, kindLabel } from "./Fields";

export interface DisposeTarget {
  b: Batch;
  productName: string;
  warehouseId: string;
  warehouseName: string;
}

// DisposeDialog is Musnahkan: how many (all on hand first) and why (expired
// first for an expired lot), then a WRITE_OFF in the lot's warehouse.
export function DisposeDialog({ target, onClose }: { target: DisposeTarget | null; onClose(): void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const writeOff = useWriteOff();
  const [qtyText, setQtyText] = useState("");
  const [kind, setKind] = useState("EXPIRED");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string>();
  const onHand = target ? Number(target.b.currentQuantity) : 0;

  useEffect(() => {
    if (!target) return;
    setQtyText(String(Number(target.b.currentQuantity)));
    setKind(levelOf(target.b) === "expired" ? "EXPIRED" : "DAMAGED");
    setNote("");
    setError(undefined);
  }, [target]);

  return (
    <FormDialog
      open={target !== null}
      onOpenChange={({ open }) => !open && onClose()}
      title={target ? t("v2.stock.dis.title", { no: target.b.batchNumber }) : ""}
      description={target ? t("v2.stock.dis.description", { name: target.productName, warehouse: target.warehouseName }) : undefined}
      saveLabel={t("v2.stock.dis.confirm")}
      cancelLabel={t("common.cancel")}
      onSubmit={async () => {
        if (!target) return false;
        const qty = readQty(qtyText);
        const problem = disposeProblem(qty, onHand);
        if (problem) {
          setError(t(`v2.stock.dis.${problem}`, { n: num(onHand, lang) }));
          return false;
        }
        await writeOff.mutateAsync({
          warehouseId: target.warehouseId,
          batchId: target.b.id,
          qty: qty!,
          kindLabel: kindLabel(t, kind),
          note,
        });
        notify(t("v2.stock.dis.done", { no: target.b.batchNumber }), "success", t("v2.stock.dis.doneHint", { n: num(qty!, lang) }));
        onClose();
      }}
      onError={(err) => notify.failed({ title: t("v2.saveFailed"), description: serverFieldError(err).message, code: errorCode(err), error: err })}
      data-testid="dispose-dialog"
    >
      <Stack gap="4">
        <FormField label={t("v2.stock.dis.qty")} required hint={t("v2.stock.dis.qtyHint", { n: num(onHand, lang) })} error={error}>
          <Input
            inputMode="numeric"
            value={qtyText}
            onChange={(e) => {
              setQtyText(e.target.value.replace(/\D/g, ""));
              setError(undefined);
            }}
            data-testid="dispose-qty"
          />
        </FormField>
        <FormField label={t("v2.stock.dis.kind")} required>
          <KindSelect value={kind} onChange={setKind} />
        </FormField>
        <FormField label={t("v2.stock.dis.note")}>
          <Input value={note} onChange={(e) => setNote(e.target.value)} />
        </FormField>
      </Stack>
    </FormDialog>
  );
}
