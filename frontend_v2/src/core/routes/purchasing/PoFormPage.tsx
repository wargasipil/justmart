import { Stack } from "@chakra-ui/react";
import { AppShell, confirm, FormPage, PageHeader, SanSkeleton } from "@wargasipil/san-ui-kit";
import { notify } from "../../lib/notify";
import { type MouseEvent, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams, useSearchParams } from "react-router";

import { POStatus } from "@gen/purchasing_iface/v1/order_pb";
import type { Warehouse } from "@gen/warehouse_iface/v1/warehouse_pb";

import { describeError, errorCode } from "../../lib/errors";
import { serverFieldError } from "../../lib/formErrors";
import { activeWarehouseId } from "../../lib/warehouse";
import {
  addProduct,
  type Agreed,
  applyAgreed,
  checkForm,
  errorCount,
  fillSuggestions,
  formOf,
  newForm,
  type PoErrors,
  type PoForm,
  removeLine,
  requestOf,
  setLine,
  setSupplier,
  setUnit,
  suggestionsOf,
  totalsOf,
} from "./model/lines";
import { CostSection, HeadSection } from "./parts/FormHead";
import { LinesSection } from "./parts/FormLines";
import { KeptOffer } from "./parts/KeptOffer";
import { adoptOldDraft, dropPo, type KeptPo, keepPo, keptPo } from "./model/draft";
import { useAuth } from "../../lib/auth";
import { asLike, NO_AGREED, useAgreed, useAllWarehouses, useCreatePo, useLowStock, usePo, useProducts, useSendPo, useUpdatePo } from "./queries";
import { K, LIST, money, useLang } from "./words";
import { missingKind } from "../../lib/errors";
import { MissingState } from "../StatusPages";

// PoFormPage is "Buat PO" / "Ubah PO" on its own page (kit FormPage; the
// purchases example's FormView): the supplier, the warehouse the goods go to,
// the due day and the invoice, then the products a search or a scan adds
// (each with its unit, quantity, price, pabrik and discount), then the cart
// discount and PPN. The save bar has Batal, "Simpan draf" (outline) and the
// solid "Simpan & kirim", with the total as its summary; on phones it is the
// bottom bar. Routes: /purchasing/new (?supplier=<id> picks the supplier,
// ?from=<po id> duplicates an order, ?suggest=1 starts from "Saran restok")
// and /purchasing/:id/edit (a draft).
export default function PoFormPage() {
  const { id = "" } = useParams();
  const [params] = useSearchParams();
  const from = id || params.get("from") || "";
  const poQ = usePo(from);
  const whQ = useAllWarehouses();
  const userId = useAuth().user?.id ?? "";
  const po = poQ.data;
  const productsQ = useProducts(po?.items.map((it) => it.productId) ?? [], po?.warehouseId ?? "");
  // An order that is not there (or not the caller's): say so, never an empty
  // form that would save a NEW order.
  const missing = from && poQ.isError ? missingKind(poQ.error) : undefined;
  if (missing) {
    return (
      <AppShell.Page width="detail" bottomBar={false}>
        <MissingState kind={missing} />
      </AppShell.Page>
    );
  }
  const loading = (from && (poQ.isPending || productsQ.loading)) || whQ.isPending;
  if (loading) {
    return (
      <AppShell.Page width="detail" bottomBar={false}>
        <Stack gap="4">
          <SanSkeleton shape="line" w="40%" h="8" />
          <SanSkeleton shape="block" h="40" />
          <SanSkeleton shape="block" h="60" />
        </Stack>
      </AppShell.Page>
    );
  }
  const warehouses = whQ.data ?? [];
  const startWarehouse = warehouses.find((w) => w.id === activeWarehouseId())?.id ?? warehouses.find((w) => w.isDefault)?.id ?? warehouses[0]?.id ?? "";
  const start = po
    ? formOf(po, productsQ.map, !id)
    : newForm(params.get("supplier") ?? "", startWarehouse);
  if (po && !id) start.warehouseId = startWarehouse;
  return (
    <FormView
      key={`${id}|${from}`}
      start={start}
      editing={id ? { id, no: po?.poNo ?? "", sent: po?.status !== POStatus.PO_STATUS_DRAFT } : undefined}
      warehouses={warehouses}
      suggest={params.get("suggest") === "1"}
      keepFor={id ? "" : userId}
    />
  );
}

interface FormViewProps {
  start: PoForm;
  // sent: a sent order no goods came in on (it stays sent; saving does not
  // send it again).
  editing?: { id: string; no: string; sent: boolean };
  warehouses: readonly Warehouse[];
  suggest: boolean;
  // keepFor: the user whose unfinished new order is kept in this browser as
  // it is typed ("" = none: editing an existing order).
  keepFor: string;
}

function FormView({ start, editing, warehouses, suggest, keepFor }: FormViewProps) {
  // ?from=<po id> on a new order = a duplicate (its Riwayat names the source).
  const [routeParams] = useSearchParams();
  const copyOf = editing ? "" : routeParams.get("from") || "";
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const [form, setForm] = useState<PoForm>(start);
  const [tried, setTried] = useState(false);
  const [serverSupplier, setServerSupplier] = useState<string>();
  const [dirty, setDirty] = useState(suggest);
  // A form kept from an earlier visit is OFFERED (Lanjutkan / Buang), never
  // applied unasked; while the offer is open nothing is kept, so ignoring it
  // cannot overwrite it.
  // An unfinished order the old screens kept (before v2.0.0, or at /lama) is
  // moved over once, then offered like this form's own.
  const [offer, setOffer] = useState<KeptPo | null>(() => {
    if (!keepFor) return null;
    adoptOldDraft(localStorage, keepFor, start.warehouseId);
    return keptPo(localStorage, keepFor);
  });
  useEffect(() => {
    if (keepFor && !offer && dirty) keepPo(localStorage, keepFor, form);
  }, [keepFor, offer, dirty, form]);
  const forget = () => keepFor && dropPo(localStorage, keepFor);
  const agreedQ = useAgreed(form.supplierId);
  const agreed: Agreed = agreedQ.data ?? NO_AGREED;
  const lowQ = useLowStock(form.warehouseId, !editing);
  const suggestions = useMemo(
    () => (lowQ.data ? suggestionsOf(lowQ.data.products, lowQ.data.threshold) : []),
    [lowQ.data],
  );
  const fresh = suggestions.filter((s) => !form.lines.some((l) => l.productId === s.product.id)).length;
  const create = useCreatePo();
  const update = useUpdatePo();
  const send = useSendPo();
  const all = checkForm(form);
  const errors: PoErrors = tried ? all : { lines: {} };
  const title = editing ? t(`${K}form.editTitle`, { no: editing.no }) : t(`${K}form.title`);
  const back = editing ? `${LIST}/${editing.id}` : LIST;

  const change = (next: PoForm) => {
    setForm(next);
    setDirty(true);
    setServerSupplier(undefined);
  };

  // A supplier's agreed prices arrive after it is picked: lines without a
  // price, or still on the old supplier's agreed price, take them.
  const lastAgreed = useRef<{ supplier: string; agreed: Agreed }>({ supplier: start.supplierId, agreed: NO_AGREED });
  useEffect(() => {
    if (!agreedQ.data) return;
    setForm((f) => {
      const prev = lastAgreed.current;
      const next = prev.supplier === f.supplierId ? applyAgreed(f, agreedQ.data) : applyAgreed(setSupplier(f, f.supplierId, prev.agreed, agreedQ.data), agreedQ.data);
      lastAgreed.current = { supplier: f.supplierId, agreed: agreedQ.data };
      return next;
    });
  }, [agreedQ.data]);

  // "Saran restok" from the list header: fill once the suggestions are in.
  const filled = useRef(false);
  useEffect(() => {
    if (!suggest || filled.current || !lowQ.data) return;
    filled.current = true;
    setForm((f) => fillSuggestions(f, suggestions, agreed));
  }, [suggest, lowQ.data, suggestions, agreed]);

  const cancel = async (e?: MouseEvent) => {
    e?.preventDefault();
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
    forget();
    navigate(back);
  };

  const tot = totalsOf(form);
  return (
    <AppShell.Page width="detail" back={{ onClick: () => void cancel() }} bottomBar={false}>
      <PageHeader.Root>
        <PageHeader.Back href={back} onClick={(e) => void cancel(e)}>
          {editing ? editing.no : t("purchasing.title")}
        </PageHeader.Back>
        <PageHeader.Title>{title}</PageHeader.Title>
        {editing?.sent && <PageHeader.Description color="orange.fg">{t("purchasing.editSentWarning")}</PageHeader.Description>}
      </PageHeader.Root>
      {offer && (
        <KeptOffer
          kept={offer}
          onResume={() => {
            setForm(offer.form);
            setOffer(null);
            setDirty(true);
          }}
          onDiscard={() => {
            forget();
            setOffer(null);
          }}
        />
      )}
      <FormPage.Root
        title={title}
        dirty={dirty}
        failedTitle={t("v2.saveFailed")}
        onError={(err) => notify.failed({ title: t("v2.saveFailed"), description: describeError(err), code: errorCode(err), error: err })}
        onSubmit={async ({ action }) => {
          setTried(true);
          if (errorCount(all) > 0) return false;
          const sendNow = action !== "draft" && !editing?.sent;
          try {
            let id: string;
            let no: string;
            if (editing) {
              const o = await update.mutateAsync({ id: editing.id, ...requestOf(form) });
              id = o.id;
              no = o.poNo;
            } else {
              // A duplicate names its source, for the new order's Riwayat (card HS1).
              const copiedFromId = copyOf;
              const o = await create.mutateAsync({ req: { supplierId: form.supplierId, ...requestOf(form), copiedFromId }, warehouseId: form.warehouseId });
              id = o.id;
              no = o.poNo;
            }
            if (sendNow) await send.mutateAsync(id);
            if (!editing) forget();
            notify(sendNow ? t(`${K}sent`, { no }) : editing?.sent ? t(`${K}saved`, { no }) : t(`${K}savedDraft`, { no }), "success");
            setDirty(false);
            navigate(`${LIST}/${id}`);
          } catch (err) {
            const fe = serverFieldError(err);
            if (fe.field === "supplierId" || fe.field === "supplier") {
              setServerSupplier(fe.message);
              return false;
            }
            throw new Error(fe.message);
          }
        }}
        data-testid="po-form"
      >
        <HeadSection
          form={form}
          errors={errors}
          editing={!!editing}
          warehouses={warehouses}
          serverSupplier={serverSupplier}
          onSupplier={(supplierId) => change({ ...form, supplierId })}
          onChange={(c) => change({ ...form, ...c })}
        />
        <LinesSection
          lines={form.lines}
          errors={errors}
          agreed={agreed}
          warehouseId={form.warehouseId}
          ppnRate={form.ppnEnabled ? form.ppnRate : 0}
          suggestions={fresh}
          onAdd={(p) => change(addProduct(form, asLike(p), agreed))}
          onFill={() => change(fillSuggestions(form, suggestions, agreed))}
          onLine={(key, c) => change(setLine(form, key, c))}
          onUnit={(key, u) => change(setUnit(form, key, u, agreed))}
          onRemove={(key) => change(removeLine(form, key))}
        />
        <CostSection form={form} errors={errors} onChange={(c) => change({ ...form, ...c })} />
        <FormPage.SaveBar
          onCancel={() => void cancel()}
          cancelLabel={t("common.cancel")}
          secondaryAction={editing?.sent ? undefined : { value: "draft", label: t(`${K}form.saveDraft`) }}
          saveLabel={editing?.sent ? t("common.save") : t(`${K}form.saveSend`)}
          summary={{ label: t(`${K}form.summary`, { count: form.lines.length }), value: money(tot.total, lang) }}
        />
      </FormPage.Root>
    </AppShell.Page>
  );
}
