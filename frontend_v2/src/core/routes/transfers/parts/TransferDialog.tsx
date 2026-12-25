import { chakra, Field, Grid, IconButton, Text, Textarea } from "@chakra-ui/react";
import { useQueryClient } from "@tanstack/react-query";
import { FormDialog } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { ArrowLeftRightIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { useAuth } from "../../../lib/auth";
import { errorCode } from "../../../lib/errors";
import { serverFieldError } from "../../../lib/formErrors";
import { canMoveStock } from "../../../lib/roles";
import { type Lot, todayIso } from "../fefo";
import {
  addLine,
  buildRequest,
  changeFrom,
  changeTo,
  checkTransfer,
  emptyDraft,
  type FieldError,
  hasErrors,
  removeLine,
  setQty,
  sideChoices,
  swap,
  totalQty,
  type TransferDraft,
  type TransferErrors,
} from "../form";
import { num, useLang } from "../format";
import { transferKeys, useAllWarehouses, useCreateTransfer } from "../queries";
import { useMyWarehouses } from "../../stock/queries";
import { useCreateRequest } from "../requestQueries";
import { buildRequestBody, checkRequest } from "../requests";
import { ProductSearch } from "./ProductSearch";
import { TransferLines } from "./TransferLines";
import { WarehouseSelect } from "./WarehouseSelect";

export interface TransferDialogProps {
  open: boolean;
  onOpenChange(details: { open: boolean }): void;
  // from is the warehouse the form starts from (the row's or the page's).
  from?: string;
}

// TransferDialog is "Pindahkan stok" (the kit example's TransferDialog; full
// screen on phones with the summary and the buttons stuck to the bottom):
// Dari -> swap -> Ke, search / scan to add products of the source, each line a
// stepper in base units, the FEFO batches under it, a note, then Batal /
// "Simpan sebagai permintaan" / the solid "Pindahkan N obat" (on phones the
// request button sits in the "..." menu). Moving sends CreateTransfer with the
// (batch, qty) lines FEFO picked (fefo.ts) and opens the transfer; a request
// sends CreateTransferRequest with (product, qty) lines, no stock cap, and
// opens the request: nothing moves until someone with access to the source
// approves it. Only owner/admin may move stock directly (CreateTransfer is
// theirs), so everyone else gets one solid "Kirim permintaan".
// The caller gives it a new key each time it opens.
export function TransferDialog({ open, onOpenChange, from }: TransferDialogProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const create = useCreateTransfer();
  const createRequest = useCreateRequest();
  const { user } = useAuth();
  // Owner/admin move stock directly; everyone else can only ask.
  const direct = canMoveStock(user?.role);
  const warehouses = useAllWarehouses().data ?? [];
  // Who only asks sees, on each side, the warehouses the server lets them
  // pair with the other side (sideChoices); owner/admin see all.
  const myWarehouses = useMyWarehouses(!direct).data;
  const mine = direct ? null : new Set((myWarehouses ?? []).map((w) => w.id));
  const main = warehouses.find((w) => w.isDefault);
  const [d, setD] = useState<TransferDraft>(() => emptyDraft(from, from && main?.id !== from ? main?.id : null));
  const [errors, setErrors] = useState<TransferErrors>({});
  // Started from a warehouse before the list loaded: Ke defaults to the main one.
  useEffect(() => {
    if (from && main && main.id !== from) setD((x) => (x.to === null && x.from === from ? { ...x, to: main.id } : x));
  }, [from, main]);
  const nameOf = (id: string | null) => warehouses.find((w) => w.id === id)?.name ?? "";
  const lotsOf = (productId: string) => qc.getQueryData<Lot[]>(transferKeys.lots(d.from ?? "", productId));
  const errText = (e?: FieldError) => (e ? t(`v2.transfers.err.${e.key}`, { n: e.vars ? num(e.vars.n, lang) : "" }) : null);
  const update = (f: (x: TransferDraft) => TransferDraft) => {
    setD(f);
    setErrors({});
  };
  const k = "v2.transfers.form.";
  const n = d.lines.length;

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t(`${k}title`)}
      size="lg"
      saveLabel={!direct ? t(`${k}requestOnly`) : n > 0 ? t(`${k}save`, { n }) : t(`${k}saveNone`)}
      secondaryAction={direct ? { value: "request", label: t(`${k}request`) } : undefined}
      cancelLabel={t("common.cancel")}
      summary={{ label: t(`${k}total`), value: t(`${k}totalValue`, { n, qty: num(totalQty(d), lang) }) }}
      onSubmit={async ({ action }) => {
        if (!direct || action === "request") {
          const found = checkRequest(d);
          setErrors(found);
          if (hasErrors(found)) return false;
          const made = await createRequest.mutateAsync(buildRequestBody(d));
          notify(t(`${k}requested`, { no: made.requestNo, name: made.fromWarehouseName || nameOf(d.from) }), "success");
          navigate(`/inventory/transfers/requests/${made.id}`);
          return;
        }
        const today = todayIso();
        const found = checkTransfer(d, lotsOf, today);
        setErrors(found);
        if (hasErrors(found)) return false;
        const made = await create.mutateAsync(buildRequest(d, lotsOf, today));
        notify(t(`${k}done`, { no: made.transferNo, name: made.toWarehouseName || nameOf(d.to) }), "success");
        navigate(`/inventory/transfers/${made.id}`);
      }}
      onError={(err) => {
        const fe = serverFieldError(err);
        notify.failed({ title: t("v2.saveFailed"), description: fe.message, code: errorCode(err), error: err });
      }}
      data-testid="transfer-dialog"
    >
      <Grid templateColumns={{ base: "1fr", md: "minmax(0, 1fr) auto minmax(0, 1fr)" }} gap="3" alignItems="start">
        <Field.Root required invalid={errors.from !== undefined}>
          <Field.Label>
            {t(`${k}from`)}
            <Field.RequiredIndicator />
          </Field.Label>
          <WarehouseSelect
            warehouses={sideChoices(warehouses, mine, d.to)}
            value={d.from}
            onChange={(id) => update((x) => changeFrom(x, id))}
            placeholder={t(`${k}pick`)}
            testId="from"
          />
          <Field.ErrorText>{errText(errors.from)}</Field.ErrorText>
        </Field.Root>
        <IconButton
          mt={{ base: "-1", md: "7" }}
          justifySelf={{ base: "center", md: "center" }}
          size="sm"
          variant="ghost"
          color="brand.fg"
          aria-label={t(`${k}swap`)}
          onClick={() => update(swap)}
        >
          <ArrowLeftRightIcon />
        </IconButton>
        <Field.Root required invalid={errors.to !== undefined}>
          <Field.Label>
            {t(`${k}to`)}
            <Field.RequiredIndicator />
          </Field.Label>
          <WarehouseSelect
            warehouses={sideChoices(warehouses, mine, d.from)}
            value={d.to}
            onChange={(id) => update((x) => changeTo(x, id))}
            placeholder={t(`${k}pick`)}
            testId="to"
          />
          <Field.ErrorText>{errText(errors.to)}</Field.ErrorText>
        </Field.Root>
      </Grid>
      <Field.Root invalid={errors.lines !== undefined}>
        <ProductSearch
          from={d.from}
          taken={d.lines.map((l) => l.productId)}
          onAdd={(p) => update((x) => addLine(x, { productId: p.id, name: p.name, sku: p.sku, unit: p.unit }))}
        />
        <Field.ErrorText>{errText(errors.lines)}</Field.ErrorText>
      </Field.Root>
      <TransferLines
        lines={d.lines}
        from={d.from}
        fromName={nameOf(d.from)}
        errors={errors.line}
        capped={direct}
        onQty={(id, qty) => update((x) => setQty(x, id, qty))}
        onRemove={(id) => update((x) => removeLine(x, id))}
      />
      <Field.Root>
        <Field.Label>
          {t(`${k}note`)}
          <Text as="span" color="ink.muted" fontWeight="normal">
            {t(`${k}optional`)}
          </Text>
        </Field.Label>
        <Textarea
          rows={2}
          autoresize
          value={d.note}
          onChange={(e) => setD((x) => ({ ...x, note: e.target.value }))}
          placeholder={t(`${k}notePlaceholder`)}
        />
      </Field.Root>
      <chakra.p m="0" textStyle="xs" color="ink.muted">
        {t(`${k}fefo`)}
      </chakra.p>
      {!direct && (
        <chakra.p m="0" textStyle="xs" color="ink.muted" data-testid="request-hint">
          {t(`${k}requestHint`, { name: nameOf(d.from) || t(`${k}from`) })}
        </chakra.p>
      )}
    </FormDialog>
  );
}
