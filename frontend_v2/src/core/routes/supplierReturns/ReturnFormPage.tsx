import { Box, Button, Card, Dialog, Field, Flex, Grid, HStack, IconButton, Input, Portal, Stack, Text } from "@chakra-ui/react";
import { useQuery } from "@tanstack/react-query";
import {
  AppShell,
  confirm,
  DatePicker,
  EmptyState,
  FormPage,
  fromIsoDate,
  isoDate,
  PageHeader,
  SanSkeleton,
  SearchInput,
  toDateValue,
  todayOf,
} from "@wargasipil/san-ui-kit";
import { BoxesIcon, InfoIcon, MinusIcon, PlusIcon, XIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { useLocation, useNavigate, useSearchParams } from "react-router";

import { ReturnReason } from "@gen/purchasing_iface/v1/return_pb";

import { ChoiceSelect } from "../../components/ChoiceSelect";
import { describeError, errorCode } from "../../lib/errors";
import { serverFieldError } from "../../lib/formErrors";
import { notify } from "../../lib/notify";
import { activeWarehouseId } from "../../lib/warehouse";
import { isNoExpiryDay } from "../../lib/expiry";
import { useFilterChoices, useMyWarehouses } from "../stock/queries";
import {
  addLine,
  checkForm,
  createRequestOf,
  type FormErrors,
  type FormLine,
  formValue,
  hasErrors,
  lineOf,
  lineValue,
  maxInUnit,
  noStartText,
  removeLine,
  type ReturnForm,
  setLine,
  stockText,
} from "./model";
import { lotsByIds, type PickedLot, poLots, searchLots, useCreateReturn, useSupplierName } from "./queries";
import { isoText, K, LIST, money, num, useLang } from "./words";

const REASONS = [ReturnReason.DAMAGED, ReturnReason.EXPIRED, ReturnReason.NOT_SELLING, ReturnReason.OTHER];

interface StartState {
  lots?: PickedLot[];
}

// ReturnFormPage is "Retur ke pemasok" (S2, ret_2.png): a full page made
// from the lots ticked on the Batch page (?batches=), from one lot's "...",
// or from a restock order's "Retur barang" (?po=, that order's delivered
// lots). One supplier per return: "Tambah batch" lists only that supplier's
// lots and lots with no supplier. Each line: the lot (ED, stock), the qty in
// any unit (at most what the lot has free), the reason (+ a note), the value
// at the lot's own cost. Info retur and Ringkasan on the right; saving makes
// the return Disiapkan (the goods set aside).
export default function ReturnFormPage() {
  const [params] = useSearchParams();
  const location = useLocation();
  const state = (location.state ?? {}) as StartState;
  const ids = (params.get("batches") ?? "").split(",").filter(Boolean);
  const poId = params.get("po") ?? "";
  const warehouseId = params.get("wh") || activeWarehouseId();
  const fromState = state.lots && state.lots.length > 0 ? state.lots : null;
  const startQ = useQuery({
    queryKey: ["purchasing", "supplierReturns", "start", ids, poId, warehouseId],
    queryFn: () => (poId ? poLots(poId, warehouseId) : lotsByIds(ids, warehouseId)),
    enabled: !fromState && (ids.length > 0 || !!poId),
    staleTime: Infinity,
  });
  const lots = fromState ?? startQ.data;
  if (!lots && (ids.length > 0 || poId) && !startQ.isError) {
    return (
      <AppShell.Page width="detail">
        <Stack gap="4">
          <SanSkeleton shape="line" w="40%" h="8" />
          <SanSkeleton shape="block" h="48" />
        </Stack>
      </AppShell.Page>
    );
  }
  if (!lots || lots.length === 0) return <NoStart poId={poId} poNo={params.get("no") ?? ""} />;
  return <FormView lots={lots} warehouseId={warehouseId} poId={poId} poNo={params.get("no") ?? ""} key={lots.map((l) => l.batch.id).join()} />;
}

function NoStart({ poId, poNo }: { poId: string; poNo: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const say = noStartText(poId, poNo);
  return (
    <AppShell.Page width="detail">
      <EmptyState.Root size="md">
        <EmptyState.Indicator>
          <BoxesIcon />
        </EmptyState.Indicator>
        <EmptyState.Title>{t(`${K}form.title`)}</EmptyState.Title>
        <EmptyState.Description data-testid="return-no-start">{t(`${K}form.${say.key}`, { no: say.no })}</EmptyState.Description>
        <EmptyState.Actions>
          {say.back === "po" ? (
            <Button colorPalette="brand" onClick={() => navigate(`/purchasing/${poId}`)}>
              {t(`${K}form.toPo`, { no: say.no })}
            </Button>
          ) : (
            <Button colorPalette="brand" onClick={() => navigate("/inventory/batches")}>
              {t(`${K}form.toBatches`)}
            </Button>
          )}
        </EmptyState.Actions>
      </EmptyState.Root>
    </AppShell.Page>
  );
}

function FormView({ lots, warehouseId, poId, poNo }: { lots: PickedLot[]; warehouseId: string; poId: string; poNo: string }) {
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const today = isoDate(todayOf());
  const create = useCreateReturn();
  const [form, setForm] = useState<ReturnForm>(() => {
    let f: ReturnForm = {
      supplierId: "",
      warehouseId,
      returnedAt: today,
      note: "",
      poId,
      lines: [],
    };
    for (const l of lots) f = addLine(f, lineOf(l.batch, { productName: l.productName, sku: l.sku }, today, l.receiptItemId ?? ""));
    return f;
  });
  const [dirty, setDirty] = useState(false);
  const [tried, setTried] = useState(false);
  const [adding, setAdding] = useState(false);
  const supplierName = useSupplierName(form.supplierId).data ?? "";
  const choices = useFilterChoices(!form.supplierId).data;
  const wh = useMyWarehouses().data?.find((w) => w.id === warehouseId);
  const errors: FormErrors = tried ? checkForm(form) : { lines: {} };
  const total = formValue(form);
  const back = poId ? `/purchasing/${poId}` : "/inventory/batches";
  const change = (next: ReturnForm) => {
    setForm(next);
    setDirty(true);
  };

  const cancel = async () => {
    if (dirty) {
      const leave = await confirm({
        destructive: true,
        title: t(`${K}form.leaveTitle`),
        description: t(`${K}form.leaveText`),
        confirmLabel: t(`${K}form.leave`),
        cancelLabel: t(`${K}form.stay`),
      });
      if (!leave) return;
    }
    navigate(back);
  };

  const supplierLabel = supplierName || "—";
  const title = t(`${K}form.title`);
  return (
    <AppShell.Page width="detail" back={{ onClick: () => void cancel() }} bottomBar={false}>
      <PageHeader.Root>
        <PageHeader.Back
          href={back}
          onClick={(e) => {
            e.preventDefault();
            void cancel();
          }}
        >
          {poId ? poNo || t("purchasing.title") : t(`${K}form.back`)}
        </PageHeader.Back>
        <PageHeader.Title>{title}</PageHeader.Title>
        <PageHeader.Description>
          {t(`${K}form.subtitle`, {
            supplier: supplierLabel,
            count: form.lines.length,
            warehouse: wh?.name ?? "—",
          })}
        </PageHeader.Description>
      </PageHeader.Root>
      <FormPage.Root
        title={title}
        dirty={dirty}
        failedTitle={t("v2.saveFailed")}
        onError={(err) =>
          notify.failed({
            title: t("v2.saveFailed"),
            description: describeError(err),
            code: errorCode(err),
            error: err,
          })
        }
        onSubmit={async () => {
          setTried(true);
          if (hasErrors(checkForm(form))) return false;
          try {
            const r = await create.mutateAsync(createRequestOf(form));
            setDirty(false);
            notify(t(`${K}form.saved`, { no: r.returnNo }), "success");
            navigate(`${LIST}/${r.id}`, { replace: true });
          } catch (err) {
            throw new Error(serverFieldError(err).message);
          }
        }}
        data-testid="return-form"
      >
        <FormPage.Section id="lines" title={t(`${K}form.lines`)} errors={Object.keys(errors.lines).length + (errors.none ? 1 : 0)}>
          <Flex
            gap="3"
            align="flex-start"
            bg="blue.subtle"
            color="blue.fg"
            rounded="md"
            px="3"
            py="2"
            mb="3"
            textStyle="sm"
            data-testid="return-info"
          >
            <Box flexShrink={0} pt="0.5">
              <InfoIcon size={16} />
            </Box>
            <Box hideBelow="md">
              <Trans i18nKey={`${K}form.info`} values={{ supplier: supplierLabel }} components={{ b: <b /> }} />
            </Box>
            <Box hideFrom="md">{t(`${K}form.infoPhone`)}</Box>
          </Flex>
          {poId && (
            <Text textStyle="xs" color="ink.muted" mb="3">
              {t(`${K}form.poPrefill`, { no: poNo || "PO" })}
            </Text>
          )}
          <Lines
            form={form}
            errors={errors}
            supplierName={supplierLabel}
            onLine={(id, c) => change(setLine(form, id, c))}
            onRemove={(id) => change(removeLine(form, id))}
          />
          <Button size="sm" variant="outline" mt="3" onClick={() => setAdding(true)} data-testid="return-add-batch">
            <PlusIcon />
            {t(`${K}form.addBatch`)}
          </Button>
          {errors.none && (
            <Text textStyle="sm" color="fg.error" mt="2">
              {t(`${K}form.errNone`)}
            </Text>
          )}
        </FormPage.Section>
        <FormPage.Section id="info" title={t(`${K}form.infoCard`)} errors={errors.supplier ? 1 : 0}>
          <Grid templateColumns={{ base: "1fr", md: "1fr 1fr" }} gap="4">
            <Field.Root required invalid={errors.supplier}>
              <Field.Label>{t(`${K}form.supplier`)}</Field.Label>
              {form.lines.some((l) => l.supplierId) ? (
                <Input value={supplierLabel} readOnly data-testid="return-supplier" />
              ) : (
                <ChoiceSelect
                  value={form.supplierId}
                  placeholder={t(`${K}form.supplierPick`)}
                  items={(choices?.suppliers ?? []).map((s) => ({
                    value: s.value,
                    label: s.label,
                  }))}
                  onChange={(v) => change({ ...form, supplierId: v })}
                  testId="return-supplier-pick"
                />
              )}
              <Field.HelperText>{t(`${K}form.supplierHint`)}</Field.HelperText>
              <Field.ErrorText>{t(`${K}form.errSupplier`)}</Field.ErrorText>
            </Field.Root>
            <Field.Root>
              <Field.Label>{t(`${K}form.date`)}</Field.Label>
              <DatePicker
                value={toDateValue(fromIsoDate(form.returnedAt) ?? todayOf())}
                max={toDateValue(todayOf())}
                onValueChange={({ iso }) => iso && change({ ...form, returnedAt: iso })}
                label={t(`${K}form.date`)}
              />
            </Field.Root>
            <Field.Root gridColumn={{ md: "span 2" }}>
              <Field.Label>{t(`${K}form.note`)}</Field.Label>
              <Input
                value={form.note}
                placeholder={t(`${K}form.notePh`)}
                onChange={(e) => change({ ...form, note: e.target.value })}
                data-testid="return-note"
              />
            </Field.Root>
          </Grid>
          <Card.Root variant="outline" mt="4" hideBelow="md" data-testid="return-summary">
            <Card.Body gap="2">
              <Text fontWeight="semibold">{t(`${K}form.summary`)}</Text>
              <HStack justify="space-between" textStyle="sm" color="ink.muted">
                <span>
                  {t(`${K}form.summaryLine`, {
                    supplier: supplierLabel,
                    count: form.lines.length,
                  })}
                </span>
                <span>{money(total, lang)}</span>
              </HStack>
              <HStack justify="space-between" borderTopWidth="2px" borderColor="ink" pt="2" fontWeight="bold">
                <span>{t(`${K}form.total`)}</span>
                <span data-testid="return-total">{money(total, lang)}</span>
              </HStack>
              <Text textStyle="xs" color="ink.muted">
                {t(`${K}form.valueHint`)}
              </Text>
            </Card.Body>
          </Card.Root>
        </FormPage.Section>
        <FormPage.SaveBar
          onCancel={() => void cancel()}
          cancelLabel={t("common.cancel")}
          saveLabel={t(`${K}form.save`)}
          summary={{
            label: t(`${K}form.totalPhone`, { count: form.lines.length }),
            value: money(total, lang),
          }}
        />
      </FormPage.Root>
      <AddLotDialog
        open={adding}
        onClose={() => setAdding(false)}
        supplierId={form.supplierId}
        supplierName={supplierName}
        warehouseId={warehouseId}
        taken={form.lines.map((l) => l.batchId)}
        onPick={(lot) => change(addLine(form, lineOf(lot.batch, { productName: lot.productName, sku: lot.sku }, today)))}
      />
    </AppShell.Page>
  );
}

interface LinesProps {
  form: ReturnForm;
  errors: FormErrors;
  supplierName: string;
  onLine(batchId: string, c: Partial<FormLine>): void;
  onRemove(batchId: string): void;
}

function Lines({ form, errors, supplierName, onLine, onRemove }: LinesProps) {
  const { t } = useTranslation();
  if (form.lines.length === 0) {
    return (
      <EmptyState.Root size="sm">
        <EmptyState.Title>{t(`${K}form.empty`)}</EmptyState.Title>
        <EmptyState.Description>{t(`${K}form.emptyHint`)}</EmptyState.Description>
      </EmptyState.Root>
    );
  }
  return (
    <Box data-testid="return-lines">
      <HStack hideBelow="md" justify="space-between" textStyle="sm" fontWeight="semibold" mb="2">
        <Text>{supplierName}</Text>
      </HStack>
      <Grid
        hideBelow="md"
        templateColumns="minmax(0, 1.6fr) 11rem 10rem 7rem 2rem"
        gap="3"
        textStyle="xs"
        fontWeight="semibold"
        color="ink.muted"
        textTransform="uppercase"
        borderBottomWidth="1px"
        borderColor="border"
        pb="2"
      >
        <span>{t(`${K}form.colItem`)}</span>
        <span>{t(`${K}form.colQty`)}</span>
        <span>{t(`${K}form.colReason`)}</span>
        <Box textAlign="end">{t(`${K}form.colValue`)}</Box>
        <span />
      </Grid>
      {form.lines.map((l) => (
        <LineRow key={l.batchId} l={l} err={errors.lines[l.batchId]} onLine={(c) => onLine(l.batchId, c)} onRemove={() => onRemove(l.batchId)} />
      ))}
    </Box>
  );
}

function LineRow({
  l,
  err,
  onLine,
  onRemove,
}: {
  l: FormLine;
  err?: FormErrors["lines"][string];
  onLine(c: Partial<FormLine>): void;
  onRemove(): void;
}) {
  const { t } = useTranslation();
  const lang = useLang();
  const fmt = (n: number) => num(n, lang);
  const lot = t(isNoExpiryDay(l.expiry) ? `${K}form.lotNoExpiry` : `${K}form.lot`, {
    batch: l.batchNumber || "—",
    expiry: isoText(l.expiry, lang),
    stock: stockText(l.free, l.units, fmt),
  });
  const units = l.units.map((u) => ({
    value: u.isBase ? "" : u.id,
    label: u.name,
  }));
  const max = maxInUnit(l);
  const unitName = l.units.find((u) => (u.isBase ? "" : u.id) === l.unitId)?.name ?? "";
  const qtyErr =
    err?.qty === "required" ? t(`${K}form.errQty`) : err?.qty === "max" ? t(`${K}form.errMax`, { max: `${fmt(max)} ${unitName}` }) : undefined;
  const step = (d: number) =>
    onLine({
      qty: String(Math.max(0, Math.min(max, (Number(l.qty) || 0) + d))),
    });
  const needNote = l.reason === ReturnReason.DAMAGED || l.reason === ReturnReason.OTHER;
  return (
    <Grid
      templateColumns={{
        base: "1fr",
        md: "minmax(0, 1.6fr) 11rem 10rem 7rem 2rem",
      }}
      gap="3"
      py="3"
      alignItems="start"
      borderBottomWidth={{ base: "0", md: "1px" }}
      borderWidth={{ base: "1px", md: "0" }}
      borderBottomColor="border"
      borderColor="border"
      rounded={{ base: "md", md: "none" }}
      px={{ base: "3", md: "0" }}
      mb={{ base: "3", md: "0" }}
      data-testid={`return-line-${l.batchNumber || l.batchId}`}
    >
      <HStack align="start" justify="space-between" minW="0">
        <Box minW="0">
          <Text fontWeight="semibold" truncate>
            {l.productName}
          </Text>
          <Text textStyle="xs" color="ink.muted" fontFamily="mono">
            {lot}
          </Text>
        </Box>
        <IconButton hideFrom="md" size="xs" variant="ghost" aria-label={t(`${K}form.remove`, { name: l.productName })} onClick={onRemove}>
          <XIcon />
        </IconButton>
      </HStack>
      <Field.Root invalid={!!qtyErr}>
        <HStack gap="1">
          <IconButton hideFrom="md" size="sm" variant="outline" aria-label="-" onClick={() => step(-1)}>
            <MinusIcon />
          </IconButton>
          <Input
            size="sm"
            w="16"
            textAlign="center"
            inputMode="numeric"
            value={l.qty}
            aria-label={t(`${K}form.qtyLabel`, { name: l.productName })}
            onChange={(e) => onLine({ qty: e.target.value.replace(/\D/g, "") })}
            data-testid="return-qty"
          />
          <IconButton hideFrom="md" size="sm" variant="outline" aria-label="+" onClick={() => step(1)}>
            <PlusIcon />
          </IconButton>
          {units.length > 1 ? (
            <ChoiceSelect
              size="sm"
              w="24"
              sameWidth={false}
              value={l.unitId}
              items={units}
              ariaLabel={t(`${K}form.unitLabel`, { name: l.productName })}
              onChange={(v) => onLine({ unitId: v })}
              testId="return-unit"
            />
          ) : (
            <Text textStyle="sm">{unitName}</Text>
          )}
        </HStack>
        <Field.ErrorText>{qtyErr}</Field.ErrorText>
      </Field.Root>
      <Stack gap="2">
        <Field.Root invalid={!!err?.reason}>
          <ChoiceSelect
            size="sm"
            value={l.reason === ReturnReason.UNSPECIFIED ? "" : String(l.reason)}
            placeholder={t(`${K}reason.pick`)}
            items={REASONS.map((r) => ({
              value: String(r),
              label: t(`${K}reason.${r}`),
            }))}
            ariaLabel={t(`${K}form.reasonLabel`, { name: l.productName })}
            onChange={(v) => onLine({ reason: Number(v) as ReturnReason })}
            testId="return-reason"
          />
          <Field.ErrorText>{t(`${K}form.errReason`)}</Field.ErrorText>
        </Field.Root>
        {needNote && (
          <Input
            size="sm"
            value={l.note}
            placeholder={t(`${K}form.notePlaceholder`)}
            onChange={(e) => onLine({ note: e.target.value })}
            data-testid="return-line-note"
          />
        )}
      </Stack>
      <Text textAlign={{ base: "start", md: "end" }} fontWeight="semibold" pt={{ md: "1.5" }} data-testid="return-line-value">
        {money(lineValue(l), lang)}
      </Text>
      <IconButton hideBelow="md" size="xs" variant="ghost" aria-label={t(`${K}form.remove`, { name: l.productName })} onClick={onRemove}>
        <XIcon />
      </IconButton>
    </Grid>
  );
}

interface AddLotDialogProps {
  open: boolean;
  onClose(): void;
  supplierId: string;
  supplierName: string;
  warehouseId: string;
  taken: string[];
  onPick(lot: PickedLot): void;
}

// AddLotDialog is "Tambah batch": the warehouse's lots in stock matching the
// search, only this supplier's and those with no supplier (S2 = b).
function AddLotDialog({ open, onClose, supplierId, supplierName, warehouseId, taken, onPick }: AddLotDialogProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const h = setTimeout(() => setQuery(text.trim()), 250);
    return () => clearTimeout(h);
  }, [text]);
  useEffect(() => {
    if (open) setText("");
  }, [open]);
  const q = useQuery({
    queryKey: ["purchasing", "supplierReturns", "lots", supplierId, warehouseId, query],
    queryFn: () => searchLots(query, supplierId, warehouseId),
    enabled: open,
  });
  const takenSet = useMemo(() => new Set(taken), [taken]);
  return (
    <Dialog.Root open={open} onOpenChange={({ open: o }) => !o && onClose()} size="md" scrollBehavior="inside">
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content data-testid="return-add-dialog">
            <Dialog.Header>
              <Dialog.Title>{supplierName ? t(`${K}add.title`, { supplier: supplierName }) : t(`${K}add.titleAny`)}</Dialog.Title>
            </Dialog.Header>
            <Dialog.Body>
              <Stack gap="3">
                <SearchInput
                  size="sm"
                  value={text}
                  onValueChange={({ value }) => setText(value)}
                  placeholder={t(`${K}add.search`)}
                  aria-label={t(`${K}add.search`)}
                />
                {supplierName && (
                  <Text textStyle="xs" color="ink.muted">
                    {t(`${K}add.hint`, { supplier: supplierName })}
                  </Text>
                )}
                {q.isPending ? (
                  <SanSkeleton shape="line" lines={4} />
                ) : (q.data ?? []).length === 0 ? (
                  <Text color="ink.muted" textStyle="sm">
                    {t(`${K}add.none`)}
                  </Text>
                ) : (
                  <Stack gap="0">
                    {(q.data ?? []).map((lot) => {
                      const b = lot.batch;
                      const free = Number(b.currentQuantity - b.heldQty);
                      const added = takenSet.has(b.id);
                      return (
                        <HStack key={b.id} justify="space-between" py="2" borderBottomWidth="1px" borderColor="border" data-testid="return-add-row">
                          <Box minW="0">
                            <Text truncate>{lot.productName}</Text>
                            <Text textStyle="xs" color="ink.muted" fontFamily="mono">
                              {b.batchNumber || "—"} · {isoText(b.expiryDate, lang)} ·{" "}
                              {t(`${K}add.free`, {
                                qty: stockText(free, b.units, (n) => num(n, lang)),
                              })}
                            </Text>
                          </Box>
                          <Button
                            size="xs"
                            variant="outline"
                            disabled={added || free <= 0}
                            onClick={() => {
                              onPick(lot);
                              onClose();
                            }}
                          >
                            {added ? t(`${K}add.added`) : t(`${K}add.pick`)}
                          </Button>
                        </HStack>
                      );
                    })}
                  </Stack>
                )}
              </Stack>
            </Dialog.Body>
            <Dialog.Footer>
              <Button variant="outline" onClick={onClose}>
                {t("common.close")}
              </Button>
            </Dialog.Footer>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}
