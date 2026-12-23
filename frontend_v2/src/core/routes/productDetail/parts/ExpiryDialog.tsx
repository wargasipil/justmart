import { Box, Input, Stack, Switch, Text } from "@chakra-ui/react";
import { FormDialog } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { type Batch, ExpirySource } from "@gen/inventory_iface/v1/batch_pb";

import { hasNoExpiry } from "../../../lib/expiry";
import { count, day, unixTime } from "../format";
import { useSetBatchExpiry } from "../mutations";
import { useExpiryChanges, useUserRefs } from "../queries";
import { FieldBox } from "./FieldBox";
import { type FieldErrors, saveFailed } from "./saveFailed";

interface ExpiryDialogProps {
  batch: Batch | null;
  productName: string;
  onClose(): void;
}

// ExpiryDialog corrects (or confirms) a received lot's expiry (old
// BatchExpiryDialog): a reason is required and every change is kept, since
// moving a date later puts expired stock back on sale; the lot's last changes
// show under the form. Managers only (SetBatchExpiry is OWNER + PHARMACIST).
export function ExpiryDialog(props: ExpiryDialogProps) {
  return <ExpiryForm key={props.batch?.id ?? "closed"} {...props} />;
}

function ExpiryForm({ batch, productName, onClose }: ExpiryDialogProps) {
  const { t } = useTranslation();
  const save = useSetBatchExpiry();
  const wasNone = !!batch && hasNoExpiry(batch);
  const [noExpiry, setNoExpiry] = useState(wasNone);
  const [date, setDate] = useState(batch && !wasNone ? batch.expiryDate : "");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<FieldErrors>({});
  const label = (iso: string, source: ExpirySource) => (hasNoExpiry({ expiryDate: iso, expirySource: source }) ? t("inventory.batches.noExpiry") : day(iso));

  const submit = async () => {
    if (!batch) return false;
    const found: FieldErrors = {};
    if (!noExpiry && !date) found.expiryDate = t("validation.required");
    if (!reason.trim()) found.reason = t("validation.required");
    setErrors(found);
    if (Object.keys(found).length > 0) return false;
    try {
      await save.mutateAsync({
        batchId: batch.id,
        expiryDate: noExpiry ? "" : date,
        expirySource: noExpiry ? ExpirySource.NONE : ExpirySource.ENTERED,
        reason: reason.trim(),
      });
    } catch (err) {
      return saveFailed(err, setErrors, { expiryDate: "expiryDate", reason: "reason" });
    }
    notify(t("inventory.batches.expiryDialog.saved"), "success");
    onClose();
  };

  return (
    <FormDialog
      open={!!batch}
      onOpenChange={({ open }) => !open && onClose()}
      title={t("inventory.batches.expiryDialog.title")}
      description={
        batch
          ? `${productName} · ${t("inventory.batches.batchNumber")} ${batch.batchNumber || "—"} · ${t("inventory.batches.qty")} ${count(batch.currentQuantity)} · ${t("inventory.batches.expiryDialog.current")}: ${label(batch.expiryDate, batch.expirySource)}`
          : undefined
      }
      saveLabel={t("inventory.batches.expiryDialog.save")}
      cancelLabel={t("common.cancel")}
      onSubmit={submit}
    >
      {batch && (
        <Stack gap="4">
          {batch.expirySource === ExpirySource.DEFAULT && (
            <Text textStyle="sm" color="fg.warning">
              {t("inventory.batches.expiryDialog.confirmHint")}
            </Text>
          )}
          <Switch.Root checked={noExpiry} onCheckedChange={(d) => setNoExpiry(d.checked)}>
            <Switch.HiddenInput />
            <Switch.Control />
            <Switch.Label>{t("inventory.batches.expiryDialog.noExpiry")}</Switch.Label>
          </Switch.Root>
          {!noExpiry && (
            <FieldBox label={t("inventory.batches.expiryDialog.newDate")} error={errors.expiryDate} required>
              <Input type="date" value={date} onChange={(e) => setDate(e.currentTarget.value)} />
            </FieldBox>
          )}
          <FieldBox label={t("inventory.batches.expiryDialog.reason")} error={errors.reason} required>
            <Input
              value={reason}
              placeholder={t("inventory.batches.expiryDialog.reasonPlaceholder")}
              onChange={(e) => setReason(e.currentTarget.value)}
            />
          </FieldBox>
          <History batchId={batch.id} label={label} />
        </Stack>
      )}
    </FormDialog>
  );
}

function History({ batchId, label }: { batchId: string; label(iso: string, source: ExpirySource): string }) {
  const { t } = useTranslation();
  const q = useExpiryChanges(batchId);
  const rows = q.data?.rows ?? [];
  const users = useUserRefs(rows.map((c) => c.changedBy));
  return (
    <Stack gap="1" borderTopWidth="1px" pt="3">
      <Text textStyle="sm" fontWeight="medium">
        {t("inventory.batches.expiryDialog.history")}
        {(q.data?.total ?? 0) > rows.length && ` (${rows.length}/${q.data?.total})`}
      </Text>
      {rows.length === 0 ? (
        <Text textStyle="sm" color="ink.muted">
          {q.isPending ? "…" : t("inventory.batches.expiryDialog.historyEmpty")}
        </Text>
      ) : (
        rows.map((c) => (
          <Box key={c.id} textStyle="sm">
            <Text>
              {t("inventory.batches.expiryDialog.historyChange", {
                from: label(c.oldExpiryDate, c.oldExpirySource),
                to: label(c.newExpiryDate, c.newExpirySource),
              })}{" "}
              <Text as="span" color="ink.muted">
                · {users.get(c.changedBy)?.name ?? "—"} · {unixTime(c.changedAt)}
              </Text>
            </Text>
            <Text color="ink.muted">{c.reason}</Text>
          </Box>
        ))
      )}
    </Stack>
  );
}
