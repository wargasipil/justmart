import { AppShell, confirm, FormPage, PageHeader } from "@wargasipil/san-ui-kit";
import { notify } from "../../lib/notify";
import { useQueryClient } from "@tanstack/react-query";
import { type MouseEvent, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router";

import { describeError, errorCode } from "../../lib/errors";
import { serverFieldError } from "../../lib/formErrors";
import { type AgrForm, checkForm, conflictsOnly, hasErrors, newForm, requestOf, serverTarget } from "./form";
import { HeadSection } from "./parts/HeadSection";
import { LinesSection } from "./parts/LinesSection";
import { agrKeys, todayIso, useCreateAgreements, useExisting, useLastBuys } from "./queries";
import { K } from "./words";

const LIST = "/inventory/price-agreements";

interface ServerErrors {
  supplier?: string;
  until?: string;
  lines?: string;
}

// NewAgreementPage is "Kesepakatan baru", a form on its own page like Buat PO
// (kit FormPage, the Price agreements example's FormView): the supplier and
// the dates, then the products a search or a scan adds, each with its
// purchase unit and agreed price. A product + unit twice in the form, or one
// the supplier already has an active agreement for, is blocked with the reason
// under the line. Save sends ONE CreatePriceAgreements (all or nothing). On
// phones the page is full screen with the count of products and Batal /
// Simpan at the bottom. `?supplier=<id>` preselects the supplier.
export default function NewAgreementPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const create = useCreateAgreements();
  const start = useMemo(() => newForm(params.get("supplier") ?? "", todayIso()), [params]);
  const [form, setForm] = useState<AgrForm>(start);
  const [tried, setTried] = useState(false);
  const [server, setServer] = useState<ServerErrors>({});
  const existing = useExisting(form.supplierId, form.lines.map((l) => l.productId));
  const lastBuys = useLastBuys(form.supplierId, form.lines);
  const all = checkForm(form, existing);
  const errors = tried ? all : conflictsOnly(all);
  const dirty = form.lines.length > 0 || form.supplierId !== start.supplierId || form.until !== "";
  const title = t(`${K}add`);

  const change = (next: AgrForm) => {
    setForm(next);
    if (Object.keys(server).length > 0) setServer({});
  };

  const cancel = async (e?: MouseEvent) => {
    e?.preventDefault();
    if (dirty) {
      const leave = await confirm({
        destructive: true,
        title: t(`${K}form.leaveTitle`),
        description: t(`${K}form.leaveText`),
        confirmLabel: t(`${K}form.leave`),
      });
      if (!leave) return;
    }
    navigate(LIST);
  };

  return (
    <AppShell.Page width="detail" back={{ onClick: () => void cancel() }} bottomBar={false}>
      <PageHeader.Root>
        <PageHeader.Back href={LIST} onClick={(e) => void cancel(e)}>
          {t(`${K}form.back`)}
        </PageHeader.Back>
        <PageHeader.Title>{title}</PageHeader.Title>
        <PageHeader.Description>{t("inventory.priceAgreements.newDescription")}</PageHeader.Description>
      </PageHeader.Root>
      <FormPage.Root
        title={title}
        dirty={dirty}
        failedTitle={t("v2.saveFailed")}
        onError={(err) => notify.failed({ title: t("v2.saveFailed"), description: describeError(err), code: errorCode(err), error: err })}
        onSubmit={async () => {
          setTried(true);
          setServer({});
          if (hasErrors(all)) return false;
          try {
            const saved = await create.mutateAsync(requestOf(form));
            notify(t(`${K}form.saved`, { count: saved.length }), "success");
            navigate(LIST);
          } catch (err) {
            const fe = serverFieldError(err);
            const target = serverTarget(fe.field);
            if (target === "toast") throw err;
            setServer({ [target]: fe.message });
            // re-read the supplier's agreements: the line the server refused is marked
            if (target === "lines") void qc.invalidateQueries({ queryKey: agrKeys.existingAll });
            return false;
          }
        }}
        data-testid="agr-form"
      >
        <HeadSection form={form} errors={errors} serverUntil={server.until} serverSupplier={server.supplier} onChange={change} />
        <LinesSection form={form} errors={errors} serverError={server.lines} lastBuys={lastBuys} onChange={change} />
        <FormPage.SaveBar
          onCancel={() => void cancel()}
          cancelLabel={t("common.cancel")}
          saveLabel={t("common.save")}
          summary={{ label: t(`${K}form.summary`, { count: form.lines.length }) }}
        />
      </FormPage.Root>
    </AppShell.Page>
  );
}
