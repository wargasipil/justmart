import { Box, Field, Grid, Input, Text } from "@chakra-ui/react";
import { DatePicker, FormDialog, fromIsoDate, isoDate, notify, SanSkeleton, toDateValue, todayOf } from "@wargasipil/san-ui-kit";
import { type KeyboardEvent, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import type { PurchaseOrder } from "@gen/purchasing_iface/v1/order_pb";

import { errorCode } from "../../../lib/errors";
import { serverFieldError } from "../../../lib/formErrors";
import { usePack } from "../../../pack/active";
import {
  checkReceive,
  hasErrors,
  pastExpiry,
  type ReceiveErrors,
  type ReceiveForm,
  type ReceiveLine,
  receiveCount,
  requestOf,
  startReceive,
  unitOfLines,
} from "../model/receive";
import { useExpiryRules, useReceive } from "../queries";
import { K, num, useLang } from "../words";

export interface ReceiveDialogProps {
  o: PurchaseOrder;
  open: boolean;
  onOpenChange(details: { open: boolean }): void;
}

const cols = { base: "1fr 1fr", md: "minmax(0, 2fr) minmax(5rem, 0.8fr) minmax(6rem, 1.2fr) minmax(7rem, 1.2fr)" };

// ReceiveDialog is "Terima barang" (a large dialog, full screen on phones):
// the supplier's invoice number and the day the goods came, then each line
// still to come with what is left filled in (in the line's own unit), its
// batch and expiry. Expiry is typed as printed on the pack ("0327"); a
// product with a shelf-life setting starts filled in, one that does not
// expire needs none. A pharmacy may not take in an expired lot (the server
// refuses it too); a retail shop is warned. The solid button says how much
// comes in. The stock lands in the order's own warehouse.
export function ReceiveDialog({ o, open, onOpenChange }: ReceiveDialogProps) {
  const { t } = useTranslation();
  const rx = usePack().features.prescriptions;
  const rulesQ = useExpiryRules(o.items.map((it) => it.productId), open);
  if (rulesQ.isPending) {
    return (
      <FormDialog open={open} onOpenChange={onOpenChange} size="lg" title={t(`${K}recv.title`, { no: o.poNo })} onSubmit={() => false}>
        <SanSkeleton shape="line" lines={4} />
      </FormDialog>
    );
  }
  return <ReceiveForm_ o={o} open={open} onOpenChange={onOpenChange} rules={rulesQ.data ?? new Map()} pharmacy={rx} />;
}

function ReceiveForm_({
  o,
  open,
  onOpenChange,
  rules,
  pharmacy,
}: ReceiveDialogProps & { rules: NonNullable<ReturnType<typeof useExpiryRules>["data"]>; pharmacy: boolean }) {
  const { t } = useTranslation();
  const lang = useLang();
  const receive = useReceive();
  const today = isoDate(todayOf());
  const [form, setForm] = useState<ReceiveForm>(() => startReceive(o.items, rules, today, pharmacy));
  const [errors, setErrors] = useState<ReceiveErrors>({ lines: {} });
  const [tried, setTried] = useState(false);
  useEffect(() => {
    if (tried) setErrors(checkReceive(form, today, pharmacy));
  }, [form, tried, today, pharmacy]);
  const setLine = (id: string, change: Partial<ReceiveLine>) =>
    setForm((f) => ({ ...f, lines: f.lines.map((l) => (l.itemId === id ? { ...l, ...change } : l)) }));
  const unit = unitOfLines(form.lines.filter((l) => Number(l.qty) > 0));
  const count = receiveCount(form);
  const countText = unit ? `${num(count, lang)} ${unit}` : t(`${K}recv.items`, { n: form.lines.filter((l) => Number(l.qty) > 0).length });

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={t(`${K}recv.title`, { no: o.poNo })}
      description={t(`${K}recv.help`, { warehouse: o.warehouseName || "—" })}
      saveLabel={t(`${K}recv.save`, { count: countText })}
      cancelLabel={t("common.cancel")}
      onSubmit={async () => {
        setTried(true);
        const e = checkReceive(form, today, pharmacy);
        setErrors(e);
        if (hasErrors(e)) return false;
        await receive.mutateAsync({ req: requestOf(o.id, form), warehouseId: o.warehouseId });
        notify(t(`${K}recv.done`, { count: countText, warehouse: o.warehouseName || "—" }), "success");
      }}
      onError={(err) => notify.failed({ title: t("v2.saveFailed"), description: serverFieldError(err).message, code: errorCode(err), error: err })}
      data-testid="receive-dialog"
    >
      <Grid templateColumns={{ base: "1fr", md: "1fr 1fr" }} gap="3">
        <Field.Root>
          <Field.Label>{t("purchasing.invoiceNo")}</Field.Label>
          <Input value={form.invoiceNo} onChange={(e) => setForm((f) => ({ ...f, invoiceNo: e.target.value }))} data-testid="recv-invoice" />
        </Field.Root>
        <Field.Root invalid={errors.receivedAt}>
          <Field.Label>{t("purchasing.receivedAt")}</Field.Label>
          <DatePicker
            value={toDateValue(fromIsoDate(form.receivedAt) ?? todayOf())}
            max={toDateValue(todayOf())}
            onValueChange={({ iso }) => iso && setForm((f) => ({ ...f, receivedAt: iso }))}
            label={t("purchasing.receivedAt")}
          />
          <Field.ErrorText>{t(`${K}recv.dayFuture`)}</Field.ErrorText>
        </Field.Root>
      </Grid>
      <Field.Root>
        <Field.Label>{t("purchasing.note")}</Field.Label>
        <Input
          value={form.note}
          onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))}
          placeholder={t(`${K}recv.notePlaceholder`)}
          data-testid="recv-note"
        />
      </Field.Root>
      <Box>
        <Grid templateColumns={cols} gap="3" hideBelow="md" pb="2" borderBottomWidth="1px" borderColor="border">
          {["purchasing.item", `${K}recv.qty`, "purchasing.batchNumber", "purchasing.expiryDate"].map((k) => (
            <Text key={k} textStyle="xs" fontWeight="semibold" color="ink.muted" textTransform="uppercase">
              {t(k)}
            </Text>
          ))}
        </Grid>
        {form.lines.map((l, i) => (
          <ReceiveRow
            key={l.itemId}
            row={i}
            line={l}
            errors={errors.lines[l.itemId] ?? {}}
            warnPast={!pharmacy && pastExpiry(l, today)}
            onChange={(c) => setLine(l.itemId, c)}
          />
        ))}
        {errors.none && (
          <Text textStyle="sm" color="red.fg" mt="2" data-testid="recv-none">
            {t(`${K}recv.none`)}
          </Text>
        )}
        <Text textStyle="xs" color="ink.muted" mt="2">
          {t("purchasing.receiveHint")}
        </Text>
      </Box>
    </FormDialog>
  );
}

interface RowProps {
  row: number;
  line: ReceiveLine;
  errors: { qty?: boolean; expiry?: "required" | "format" | "past" };
  warnPast: boolean;
  onChange(change: Partial<ReceiveLine>): void;
}

// toNextRow is Enter in a line's field: the same field of the next line takes
// the focus (its text selected), as on the old screen where Enter in an expiry
// jumped to the next line's. The last line's Enter does nothing: it never
// saves the dialog by accident.
function toNextRow(e: KeyboardEvent<HTMLInputElement>) {
  if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
  e.preventDefault();
  const el = e.currentTarget;
  const field = el.dataset.recvField;
  const row = Number(el.dataset.recvRow);
  const next = el.closest("[role=dialog]")?.querySelector<HTMLInputElement>(`input[data-recv-field="${field}"][data-recv-row="${row + 1}"]`);
  if (next) {
    next.focus();
    next.select();
  }
}

// ReceiveRow is one line still to come: its name with "dipesan 5 box · 2
// sudah masuk", how many came now, the batch and the expiry. On phones the
// fields sit under the name, each with its label. Enter moves to the same
// field of the next line.
function ReceiveRow({ row, line, errors, warnPast, onChange }: RowProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const what = (k: string) => t(`${K}lineLabel`, { what: t(k), name: line.name });
  const nav = (field: string) => ({ "data-recv-field": field, "data-recv-row": row, onKeyDown: toNextRow });
  const expiryError =
    errors.expiry === "required" ? t(`${K}recv.expiryRequired`) : errors.expiry === "format" ? t(`${K}recv.expiryFormat`) : t("serverErrors.purchasing.expiryPast");
  return (
    <Grid templateColumns={cols} gap="3" py="3" alignItems="start" borderBottomWidth="1px" borderColor="border" data-testid={`recv-${line.itemId}`}>
      <Box gridColumn={{ base: "1 / -1", md: "auto" }} minW="0" pt={{ md: "2" }}>
        <Text>{line.name}</Text>
        <Text textStyle="xs" color="ink.muted">
          {t(`${K}recv.ordered`, { n: `${num(line.ordered, lang)} ${line.unitName}`, m: num(line.before, lang) })}
        </Text>
      </Box>
      <Field.Root invalid={errors.qty}>
        <Field.Label hideFrom="md" textStyle="xs" color="ink.muted">
          {t(`${K}recv.qty`)} ({line.unitName})
        </Field.Label>
        <Input inputMode="numeric" value={line.qty} aria-label={what(`${K}recv.qty`)} onChange={(e) => onChange({ qty: e.target.value.replace(/\D/g, "") })} {...nav("qty")} />
        <Field.ErrorText>{t(`${K}recv.qtyMax`, { n: num(line.left, lang) })}</Field.ErrorText>
      </Field.Root>
      <Field.Root>
        <Field.Label hideFrom="md" textStyle="xs" color="ink.muted">
          {t("purchasing.batchNumber")}
        </Field.Label>
        <Input value={line.batch} aria-label={what("purchasing.batchNumber")} onChange={(e) => onChange({ batch: e.target.value })} {...nav("batch")} />
      </Field.Root>
      <Field.Root invalid={!!errors.expiry}>
        <Field.Label hideFrom="md" textStyle="xs" color="ink.muted">
          {t("purchasing.expiryDate")}
        </Field.Label>
        {line.kind === "none" ? (
          <Text textStyle="sm" color="ink.muted" pt="2">
            {t("inventory.batches.noExpiry")}
          </Text>
        ) : (
          <>
            <Input
              inputMode="numeric"
              value={line.expiry}
              placeholder={t(`${K}recv.expiryHolder`)}
              aria-label={what("purchasing.expiryDate")}
              onChange={(e) => onChange({ expiry: e.target.value, kind: "typed" })}
              {...nav("expiry")}
            />
            {line.kind === "default" && !errors.expiry && (
              <Field.HelperText textStyle="xs">{t(`${K}recv.expiryDefault`)}</Field.HelperText>
            )}
            {warnPast && !errors.expiry && (
              <Field.HelperText textStyle="xs" color="orange.fg">
                {t(`${K}recv.expiryPastWarn`)}
              </Field.HelperText>
            )}
            <Field.ErrorText>{expiryError}</Field.ErrorText>
          </>
        )}
      </Field.Root>
    </Grid>
  );
}
