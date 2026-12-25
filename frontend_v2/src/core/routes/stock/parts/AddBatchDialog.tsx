import { Button, Field, HStack, Input, SimpleGrid, Stack, Text } from "@chakra-ui/react";
import { DatePicker, formatMoney, FormDialog, fromIsoDate, MoneyInput, toDateValue } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Product } from "@gen/inventory_iface/v1/product_pb";

import { manufacturerClient, productClient, supplierClient } from "../../../lib/clients";
import { errorCode } from "../../../lib/errors";
import { serverFieldError } from "../../../lib/formErrors";
import { usePack } from "../../../pack/active";
import { defaultExpiry } from "../../purchasing/model/receive";
import { useExpiryRules } from "../../purchasing/queries";
import { num, useLang } from "../format";
import { baseQty, type NewBatchForm, newBatchCost, newBatchExpired, newBatchExpiry, newBatchProblem, perBaseCost } from "../model/adjust";
import { useCreateBatch } from "../mutations";
import { useManufacturerRefs, useSupplierRefs } from "../queries";
import { FormField } from "./Fields";
import { PickSearch } from "./PickSearch";
import { ChoiceSelect } from "../../../components/ChoiceSelect";

export interface AddBatchTarget {
  warehouseId: string;
  warehouseName: string;
  // opened from a product's page: the product is fixed
  product?: Product;
}

const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const empty = (): NewBatchForm => ({ productId: "", qty: "", unitId: "", factor: 1, batchNumber: "", expiry: "", kind: "typed", receivedAt: todayIso(), cost: 0 });

const searchProducts = async (query: string) => (await productClient.listProducts({ query, limit: 8 })).products.filter((p) => p.active);
const searchSuppliers = async (query: string) => (await supplierClient.listSuppliers({ query, limit: 8 })).suppliers.filter((s) => s.active);
const searchMakers = async (query: string) => (await manufacturerClient.searchManufacturers({ query, limit: 8 })).manufacturers;

// AddBatchDialog is Tambah batch (old Batches "add lot" drawer, CreateBatch):
// stock that arrives without a purchase order — opening stock, a gift, a
// found box. The product, how many (in any of its units), the batch and its
// expiry as printed on the pack (pre-filled from the product's expiry
// setting, never for a prescription medicine), the day it came, the cost
// in the chosen unit (the price of one box as the invoice says it; the lot
// keeps it exactly and the per-base cost is shown under it), and optionally
// who sold and who made it. The stock lands in
// the warehouse the page shows. Managers only.
export function AddBatchDialog({ target, onClose }: { target: AddBatchTarget | null; onClose(): void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const pharmacy = usePack().features.prescriptions;
  const create = useCreateBatch();
  const [form, setForm] = useState<NewBatchForm>(empty);
  const [product, setProduct] = useState<Product | null>(null);
  const [supplierId, setSupplierId] = useState("");
  const [makerId, setMakerId] = useState("");
  const [shown, setShown] = useState<Record<string, boolean>>({});
  const rules = useExpiryRules(product ? [product.id] : [], target !== null && product !== null).data;
  const supplier = useSupplierRefs(supplierId ? [supplierId] : [])?.get(supplierId);
  const maker = useManufacturerRefs(makerId ? [makerId] : [])?.get(makerId);
  const set = (part: Partial<NewBatchForm>) => setForm((f) => ({ ...f, ...part }));

  useEffect(() => {
    if (!target) return;
    setForm({ ...empty(), productId: target.product?.id ?? "" });
    setProduct(target.product ?? null);
    setSupplierId("");
    setMakerId("");
    setShown({});
  }, [target]);

  // The expiry follows the product's setting until someone types one.
  const rule = product ? rules?.get(product.id) : undefined;
  useEffect(() => {
    if (!product) return;
    setForm((f) => {
      if (f.kind === "typed" && f.expiry !== "") return f;
      const d = defaultExpiry(rule, f.receivedAt, pharmacy);
      return { ...f, expiry: d.expiry, kind: d.kind };
    });
  }, [product, rule, form.receivedAt, pharmacy]);

  const problem = newBatchProblem(form, { today: todayIso(), pharmacy });
  // A shop may take in a lot that already expired (it is only warned); a
  // pharmacy may not (problem.expiry === "past").
  const warnPast = !pharmacy && newBatchExpired(form, todayIso());
  const err = (k: keyof NonNullable<typeof problem>) => (shown.submit && problem?.[k] ? problem[k] : undefined);
  const units = product ? [...product.units].filter((u) => u.active).sort((a, b) => Number(a.factor) - Number(b.factor)) : [];
  const base = units.find((u) => u.isBase)?.name || product?.unit || "";
  const unitName = units.find((u) => u.id === form.unitId)?.name ?? base;
  const money = (v: number) => formatMoney(v, lang);

  return (
    <FormDialog
      open={target !== null}
      onOpenChange={({ open }) => !open && onClose()}
      title={t("v2.stock.add.title")}
      description={target ? t("v2.stock.add.description", { warehouse: target.warehouseName }) : undefined}
      saveLabel={t("v2.stock.add.save")}
      cancelLabel={t("common.cancel")}
      size="lg"
      onSubmit={async () => {
        if (!target) return false;
        if (problem) {
          setShown({ submit: true });
          return false;
        }
        await create.mutateAsync({
          warehouseId: target.warehouseId,
          productId: form.productId,
          supplierId,
          manufacturerId: makerId,
          batchNumber: form.batchNumber.trim(),
          ...newBatchExpiry(form),
          ...newBatchCost(form),
          receivedAt: form.receivedAt,
          quantity: baseQty(form),
        });
        notify(
          t("v2.stock.add.done", { name: product?.name ?? "" }),
          "success",
          t("v2.stock.add.doneHint", { n: num(baseQty(form), lang), unit: base, warehouse: target.warehouseName }),
        );
        onClose();
      }}
      onError={(e) => notify.failed({ title: t("v2.saveFailed"), description: serverFieldError(e).message, code: errorCode(e), error: e })}
      data-testid="add-batch-dialog"
    >
      <Stack gap="4">
        <FormField label={t("v2.stock.add.product")} required error={err("product") ? t("v2.stock.add.productRequired") : undefined}>
          <PickSearch<Product>
            value={form.productId}
            chosen={
              product && (
                <Text as="span" truncate>
                  {product.name}{" "}
                  <Text as="span" color="ink.muted" fontFamily="mono">
                    {product.sku}
                  </Text>
                </Text>
              )
            }
            fixed={!!target?.product}
            onPick={(p) => {
              setProduct(p);
              set({ productId: p?.id ?? "", unitId: "", factor: 1, expiry: "", kind: "typed" });
            }}
            search={searchProducts}
            itemOf={(p) => ({ id: p.id, label: p.name, hint: p.sku })}
            queryKey="add-batch-product"
            placeholder={t("v2.stock.add.productSearch")}
            ariaLabel={t("v2.stock.add.product")}
            empty={t("v2.stock.add.noProduct")}
            invalid={!!err("product")}
            testId="add-batch-product"
          />
        </FormField>
        <SimpleGrid columns={{ base: 1, md: 2 }} gap="4">
          <FormField
            label={t("v2.stock.add.qty")}
            required
            error={err("qty") ? t("v2.stock.add.qtyRequired") : undefined}
            hint={form.factor > 1 && /^\d+$/.test(form.qty) ? t("v2.stock.add.qtyBase", { n: num(baseQty(form), lang), unit: base }) : undefined}
          >
            <HStack gap="2">
              <Input
                inputMode="numeric"
                value={form.qty}
                onChange={(e) => set({ qty: e.target.value.replace(/\D/g, "") })}
                aria-label={t("v2.stock.add.qty")}
                data-testid="add-batch-qty"
              />
              {units.length > 1 && (
                <ChoiceSelect
                  w="36"
                  flexShrink={0}
                  sameWidth={false}
                  value={form.unitId || units.find((u) => u.isBase)?.id || ""}
                  onChange={(v) => {
                    const u = units.find((x) => x.id === v);
                    set({ unitId: u && !u.isBase ? u.id : "", factor: u ? Number(u.factor) || 1 : 1 });
                  }}
                  ariaLabel={t("v2.stock.add.unit")}
                  testId="add-batch-unit"
                  items={units.map((u) => ({ value: u.id, label: u.isBase ? u.name : `${u.name} (${num(u.factor, lang)})` }))}
                />
              )}
              {units.length <= 1 && base && (
                <Text textStyle="sm" color="ink.muted" flexShrink={0}>
                  {unitName}
                </Text>
              )}
            </HStack>
          </FormField>
          <FormField label={t("v2.stock.add.batch")}>
            <Input value={form.batchNumber} onChange={(e) => set({ batchNumber: e.target.value })} fontFamily="mono" data-testid="add-batch-number" />
          </FormField>
        </SimpleGrid>
        <SimpleGrid columns={{ base: 1, md: 2 }} gap="4">
          <Field.Root invalid={!!err("expiry")} required={form.kind !== "none"}>
            <Field.Label>
              {t("v2.stock.add.expiry")}
              <Field.RequiredIndicator />
            </Field.Label>
            {form.kind === "none" ? (
              <HStack justify="space-between" w="full" minH="10">
                <Text textStyle="sm" color="ink.muted">
                  {t("inventory.batches.noExpiry")}
                </Text>
                <Button size="xs" variant="ghost" onClick={() => set({ kind: "typed", expiry: "" })}>
                  {t("v2.stock.add.expiryFill")}
                </Button>
              </HStack>
            ) : (
              <Input
                value={form.expiry}
                placeholder={t("v2.stock.add.expiryHolder")}
                onChange={(e) => set({ expiry: e.target.value, kind: "typed" })}
                aria-label={t("v2.stock.add.expiry")}
                data-testid="add-batch-expiry"
              />
            )}
            {form.kind === "default" && !err("expiry") && !warnPast && <Field.HelperText>{t("v2.stock.add.expiryDefault")}</Field.HelperText>}
            {warnPast && (
              <Field.HelperText color="orange.fg" data-testid="add-batch-expiry-warn">
                {t("v2.stock.add.expiryPastWarn")}
              </Field.HelperText>
            )}
            <Field.ErrorText>
              {err("expiry") === "format"
                ? t("v2.stock.add.expiryFormat")
                : err("expiry") === "past"
                  ? t("v2.stock.add.expiryPast")
                  : t("v2.stock.add.expiryRequired")}
            </Field.ErrorText>
            {form.kind !== "none" && (
              <Button size="xs" variant="ghost" mt="1" px="1" alignSelf="flex-start" onClick={() => set({ kind: "none", expiry: "" })}>
                {t("v2.stock.add.noExpiry")}
              </Button>
            )}
          </Field.Root>
          <FormField label={t("v2.stock.add.received")} required>
            <DatePicker
              value={toDateValue(fromIsoDate(form.receivedAt)!)}
              onValueChange={({ iso }) => iso && set({ receivedAt: iso })}
              max={toDateValue(fromIsoDate(todayIso())!)}
              label={t("v2.stock.add.received")}
            />
          </FormField>
        </SimpleGrid>
        <FormField
          label={unitName ? t("v2.stock.add.costPer", { unit: unitName }) : t("v2.stock.add.cost")}
          hint={
            form.factor > 1 && form.cost > 0
              ? `${t("v2.stock.add.costBase", { cost: money(perBaseCost(form)), unit: base })} ${t("v2.stock.add.costHint")}`
              : t("v2.stock.add.costHint")
          }
        >
          <MoneyInput
            value={form.cost}
            onValueChange={({ value }) => set({ cost: Math.max(0, Math.round(value ?? 0)) })}
            aria-label={unitName ? t("v2.stock.add.costPer", { unit: unitName }) : t("v2.stock.add.cost")}
            data-testid="add-batch-cost"
          />
        </FormField>
        <SimpleGrid columns={{ base: 1, md: 2 }} gap="4">
          <FormField label={t("v2.stock.add.supplier")}>
            <PickSearch
              value={supplierId}
              chosen={supplier?.name}
              onPick={(s) => setSupplierId(s?.id ?? "")}
              search={searchSuppliers}
              itemOf={(s) => ({ id: s.id, label: s.name, hint: s.code })}
              queryKey="add-batch-supplier"
              placeholder={t("v2.stock.add.supplierSearch")}
              ariaLabel={t("v2.stock.add.supplier")}
              empty={t("v2.stock.add.noMatch")}
            />
          </FormField>
          <FormField label={t("v2.stock.add.maker")} hint={t("v2.stock.add.makerHint")}>
            <PickSearch
              value={makerId}
              chosen={maker?.name}
              onPick={(m) => setMakerId(m?.id ?? "")}
              search={searchMakers}
              itemOf={(m) => ({ id: m.id, label: m.name, hint: m.code })}
              queryKey="add-batch-maker"
              placeholder={t("v2.stock.add.makerSearch")}
              ariaLabel={t("v2.stock.add.maker")}
              empty={t("v2.stock.add.noMatch")}
            />
          </FormField>
        </SimpleGrid>
      </Stack>
    </FormDialog>
  );
}
