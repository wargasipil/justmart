import { Alert, Stack } from "@chakra-ui/react";
import { AppShell, confirm, FormPage, PageHeader, SanSkeleton, todayOf } from "@wargasipil/san-ui-kit";
import { notify } from "../../../core/lib/notify";
import { type MouseEvent, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams, useSearchParams } from "react-router";

import type { Prescription } from "@gen/prescription_iface/v1/prescription_pb";

import { describeError, errorCode } from "../../../core/lib/errors";
import { serverFieldError } from "../../../core/lib/formErrors";
import { canEditRx, checkRx, formOf, lineErrors, newForm, patientErrors, requestOf, rxErrorsOfServerField, type RxErrors, type RxForm } from "../../../core/lib/rx";
import { LinesSection, MoreSection, PatientSection } from "./parts/FormSections";
import { K, statusText } from "./parts/rows";
import { useCreateRx, useCustomerPhone, useProductUnits, useRx, useUpdateRx } from "./queries";
import { fillHref, LIST } from "./useRxActions";

// RxFormPage is "Resep baru" (/prescriptions/new) and its edit
// (/prescriptions/:id/edit), a big form on its own page (kit FormPage):
// Pasien & dokter, Obat with its lines, Lainnya (biaya jasa, catatan). The
// save bar has Batal, Simpan (outline) and the solid "Simpan & tebus di
// kasir", the usual next step. From the cashier (?returnTo=pos&patient=)
// the patient is prefilled, and Batal goes back to the cashier, which still
// holds its cart.
export default function RxFormPage() {
  const { id = "" } = useParams();
  const rxQ = useRx(id);
  const ids = rxQ.data?.items.map((i) => i.productId) ?? [];
  const products = useProductUnits(ids);
  if (id && (rxQ.isPending || products.loading)) {
    return (
      <AppShell.Page width="detail" bottomBar={false}>
        <Stack gap="4">
          <SanSkeleton shape="line" w="40%" h="8" />
          <SanSkeleton shape="block" h="64" />
        </Stack>
      </AppShell.Page>
    );
  }
  if (rxQ.data && !canEditRx(rxQ.data).ok) return <EditLocked r={rxQ.data} />;
  return <RxFormView editing={rxQ.data ? { id: rxQ.data.id, no: rxQ.data.rxNo, form: formOf(rxQ.data, products.map, todayOf()) } : null} />;
}

// EditLocked is /prescriptions/:id/edit for a prescription that can no longer
// change (partly given, or no longer active): the reason and the way back,
// never a form whose save the server would refuse.
function EditLocked({ r }: { r: Prescription }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const back = `${LIST}/${r.id}`;
  const given = r.status === "ACTIVE" && canEditRx(r).given;
  return (
    <AppShell.Page width="detail" back={{ href: back, onClick: () => navigate(back) }}>
      <PageHeader.Root>
        <PageHeader.Back
          href={back}
          onClick={(e: MouseEvent) => {
            e.preventDefault();
            navigate(back);
          }}
        >
          {r.rxNo}
        </PageHeader.Back>
        <PageHeader.Title>{t(`${K}editTitle`, { no: r.rxNo })}</PageHeader.Title>
      </PageHeader.Root>
      <Alert.Root status="info" data-testid="rx-edit-locked">
        <Alert.Indicator />
        <Alert.Title fontWeight="normal">{given ? t(`${K}editLocked`) : t(`${K}readOnly`, { status: statusText(t, r).toLowerCase() })}</Alert.Title>
      </Alert.Root>
    </AppShell.Page>
  );
}

function RxFormView({ editing }: { editing: { id: string; no: string; form: RxForm } | null }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const fromPos = params.get("returnTo") === "pos";
  const patientId = params.get("patient") ?? "";
  const create = useCreateRx();
  const update = useUpdateRx();
  const [form, setForm] = useState<RxForm>(() => editing?.form ?? newForm(todayOf()));
  const [errors, setErrors] = useState<RxErrors>({ lines: {} });
  const [tried, setTried] = useState(false);
  const [dirty, setDirty] = useState(false);
  const back = editing ? `${LIST}/${editing.id}` : fromPos ? "/pos" : LIST;

  // The cashier's customer becomes the patient.
  const patient = useCustomerPhone(editing ? "" : patientId).data;
  const prefilled = useRef(false);
  useEffect(() => {
    if (!patient || prefilled.current) return;
    prefilled.current = true;
    setForm((f) => (f.customerId ? f : { ...f, customerId: patient.id, customerName: patient.name }));
  }, [patient]);

  const change = (f: RxForm) => {
    setForm(f);
    setDirty(true);
    if (tried) setErrors(checkRx(f));
  };

  const cancel = async (e?: MouseEvent) => {
    e?.preventDefault();
    if (dirty) {
      const leave = await confirm({
        destructive: true,
        title: t("v2.purchasing.form.leaveTitle"),
        description: t("v2.purchasing.form.leaveText"),
        confirmLabel: t("v2.purchasing.form.leave"),
        cancelLabel: t("v2.purchasing.form.stay"),
      });
      if (!leave) return;
    }
    navigate(back);
  };

  const title = editing ? t(`${K}editTitle`, { no: editing.no }) : t(`${K}formTitle`);
  const count = form.lines.filter((l) => l.productId).length;
  return (
    <AppShell.Page width="detail" back={{ onClick: () => void cancel() }} bottomBar={false}>
      <PageHeader.Root>
        <PageHeader.Back href={back} onClick={(e) => void cancel(e)}>
          {editing ? editing.no : fromPos ? t("nav.pos") : t(`${K}back`)}
        </PageHeader.Back>
        <PageHeader.Title>{title}</PageHeader.Title>
      </PageHeader.Root>
      <FormPage.Root
        title={title}
        dirty={dirty}
        failedTitle={t("v2.saveFailed")}
        onError={(err) => notify.failed({ title: t("v2.saveFailed"), description: describeError(err), code: errorCode(err), error: err })}
        onSubmit={async ({ action }) => {
          setTried(true);
          const e = checkRx(form);
          setErrors(e);
          if (patientErrors(e) + lineErrors(e) > 0) return false;
          try {
            const req = requestOf(form);
            const saved = editing ? await update.mutateAsync({ id: editing.id, ...req }) : await create.mutateAsync(req);
            if (!saved) return false;
            notify(t(`${K}saved`, { no: saved.rxNo }), "success");
            setDirty(false);
            navigate(action === "keep" ? `${LIST}/${saved.id}` : fillHref(saved.id));
          } catch (err) {
            const fe = serverFieldError(err);
            const onField = rxErrorsOfServerField(fe.field);
            if (patientErrors(onField) + lineErrors(onField) > 0) setErrors(onField);
            throw new Error(fe.message);
          }
        }}
        data-testid="rx-form"
      >
        <PatientSection form={form} errors={errors} onChange={change} patientFixed={!!editing} />
        <LinesSection form={form} errors={errors} onChange={change} />
        <MoreSection form={form} errors={errors} onChange={change} />
        <FormPage.SaveBar
          onCancel={() => void cancel()}
          cancelLabel={t(`${K}cancelForm`)}
          secondaryAction={{ value: "keep", label: t(`${K}save`) }}
          saveLabel={t(`${K}saveFill`)}
          summary={{ label: t(`${K}summary`, { count }) }}
        />
      </FormPage.Root>
    </AppShell.Page>
  );
}
