import { AppShell, confirm, FormPage, PageHeader } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { useMemo, useState, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate, useSearchParams } from "react-router";

import type { Category } from "@gen/inventory_iface/v1/category_pb";
import type { Product } from "@gen/inventory_iface/v1/product_pb";

import { describeError, errorCode } from "../../../lib/errors";
import { kindFromSearch, type AddState } from "../view";
import { checkForm, type FormErrors } from "./checks";
import { ExpirySection } from "./ExpirySection";
import { emptyForm, formOf, noPhoto, type PhotoState, type ProductForm, sameForm } from "./form";
import { InfoSection } from "./InfoSection";
import { MakersSection } from "./MakersSection";
import { useSaveProduct } from "./save";
import { UnitsSection } from "./UnitsSection";

export interface FormViewProps {
  // editing is the product being changed; without it the page adds one.
  editing?: Product;
  categories: readonly Category[];
  pharmacy: boolean;
}

// FormView is the add / edit product page (kit FormPage, ported from the kit's
// Products example): the back link and title, the section list on the left,
// four section cards, and the save bar (Batal / Simpan & tambah lagi /
// Simpan). Save checks the whole form first (the answers then follow every
// change); with errors the page goes to the first section that has some.
// After Save it opens the product's page; "Simpan & tambah lagi" (add only)
// empties the form. Cancel and the back links ask first when something
// changed. The kit's "Opening stock" card is left out: CreateProduct takes no
// stock (stock comes in with a restock receipt or a stocktake).
export function FormView({ editing, categories, pharmacy }: FormViewProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [search] = useSearchParams();
  // A pack's list (e.g. Bahan baku) opens the add page with its own way back
  // and title; ?kind=ingredient creates an ingredient.
  const from = useLocation().state as Partial<AddState> | null;
  const kind = kindFromSearch(search);
  const save = useSaveProduct();
  const start = useMemo(() => (editing ? formOf(editing, categories) : emptyForm(kind)), [editing, categories, kind]);
  const [form, setForm] = useState<ProductForm>(start);
  const [photo, setPhoto] = useState<PhotoState>(noPhoto);
  const [tried, setTried] = useState(false);
  const [serverErrors, setServerErrors] = useState<FormErrors>({});
  const [round, setRound] = useState(0);
  const errors: FormErrors = { ...(tried ? checkForm(form) : {}), ...serverErrors };
  const dirty = !sameForm(form, start) || photo.file !== null || photo.removed;
  const title = t(editing ? "inventory.products.editTitle" : (from?.title ?? "inventory.products.addTitle"));
  const props = { form, errors, categories, pharmacy, cost: Number(editing?.referenceCost ?? 0n) };
  // Editing returns to the product's page, or to the list when the split
  // view's panel opened the form (its address carries the open panel).
  const back = editing ? (from?.back ?? `/products/${editing.id}`) : (from?.back ?? "/products");

  const change = (next: ProductForm) => {
    setForm(next);
    // A server answer holds until its field changes.
    if (Object.keys(serverErrors).length > 0) setServerErrors({});
  };

  const cancel = async (e?: MouseEvent) => {
    e?.preventDefault();
    if (dirty) {
      const leave = await confirm({
        destructive: true,
        title: t("v2.products.form.leaveTitle"),
        description: t("v2.products.form.leaveText"),
        confirmLabel: t("v2.products.form.leave"),
      });
      if (!leave) return;
    }
    navigate(back);
  };

  const clear = () => {
    setForm(emptyForm(kind));
    setPhoto(noPhoto);
    setTried(false);
    setServerErrors({});
    setRound((n) => n + 1);
  };

  return (
    <AppShell.Page width="detail" back={{ onClick: () => void cancel() }} bottomBar={false}>
      <PageHeader.Root>
        <PageHeader.Back href={back} onClick={(e) => void cancel(e)}>
          {editing ? editing.name : t(from?.backLabel ?? "inventory.products.title")}
        </PageHeader.Back>
        <PageHeader.Title>{title}</PageHeader.Title>
      </PageHeader.Root>
      <FormPage.Root
        key={round}
        title={title}
        dirty={dirty}
        failedTitle={t("v2.products.form.saveFailed")}
        onError={(err) =>
          notify.failed({ title: t("v2.products.form.saveFailed"), description: describeError(err), code: errorCode(err), error: err })
        }
        onSubmit={async ({ andNew }) => {
          setTried(true);
          setServerErrors({});
          if (Object.keys(checkForm(form)).length > 0) return false;
          const out = await save(form, photo, editing);
          if (!out.ok) {
            setServerErrors(out.errors);
            return false;
          }
          const { name, sku, id } = out.product;
          if (editing) notify(t("v2.products.form.saved", { name }), "success");
          else notify(t("v2.products.form.added", { name }), "success", t(andNew ? "v2.products.form.addedNext" : "v2.products.form.skuLine", { sku }));
          if (!andNew) navigate(editing && from?.back ? from.back : `/products/${id}`);
        }}
      >
        <FormPage.Nav />
        <InfoSection
          {...props}
          onChange={change}
          photo={photo}
          onPhoto={setPhoto}
          productId={editing?.id}
          imageVersion={Number(editing?.imageUpdatedAt ?? 0n)}
        />
        <UnitsSection {...props} onChange={change} />
        <MakersSection {...props} onChange={change} />
        <ExpirySection {...props} onChange={change} />
        <FormPage.SaveBar onCancel={() => void cancel()} onSaveAndNew={editing ? undefined : clear} />
      </FormPage.Root>
    </AppShell.Page>
  );
}
