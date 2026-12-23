import { Box, Button, Field, Grid, IconButton, Input, InputGroup, SimpleGrid, Text, Textarea } from "@chakra-ui/react";
import { DatePicker, FormPage, fromIsoDate, icons, MoneyInput, toDateValue } from "@wargasipil/san-ui-kit";
import { notify } from "../../../../core/lib/notify";
import { UserPlusIcon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { Customer } from "@gen/customer_iface/v1/customer_pb";
import type { Product } from "@gen/inventory_iface/v1/product_pb";

import { type CustForm, CustomerDialog } from "../../../../core/routes/customers/parts/CustomerDialog";
import { useCreateCustomer } from "../../../../core/routes/customers/queries";
import { addProduct, emptyLine, type FormLine, lineErrors, patientErrors, type RxErrors, type RxForm, withIssued } from "../../../../core/lib/rx";
import { searchCustomers, searchProducts } from "../queries";
import { PickSearch } from "./PickSearch";
import { K } from "./rows";

export interface SectionProps {
  form: RxForm;
  errors: RxErrors;
  onChange(form: RxForm): void;
  // the patient is fixed when editing (UpdatePrescription keeps the customer).
  patientFixed?: boolean;
}

const dateOf = (iso: string | null | undefined) => (iso ? fromIsoDate(iso) : null);

// PatientSection is "Pasien & dokter": the patient (a customer, searched on
// the server), the doctor, usia / berat / alergi, Terbit and Berlaku hingga
// (90 days after Terbit until picked).
export function PatientSection({ form, errors, onChange, patientFixed }: SectionProps) {
  const { t } = useTranslation();
  const set = (c: Partial<RxForm>) => onChange({ ...form, ...c });
  // "Pasien baru": a patient not yet a customer is added right here (the
  // dialog the Pelanggan page uses) and becomes this prescription's patient,
  // so the form, and the cashier's round trip behind it, is never left.
  const create = useCreateCustomer();
  const [adding, setAdding] = useState<{ open: boolean; name: string }>({ open: false, name: "" });
  const addPatient = async (c: CustForm) => {
    const made = await create.mutateAsync(c);
    set({ customerId: made.id, customerName: made.name });
    notify(t(`${K}patientAdded`, { name: made.name }), "success");
  };
  return (
    <FormPage.Section id="patient" title={t(`${K}secPatient`)} errors={patientErrors(errors)}>
      <SimpleGrid columns={{ base: 1, md: 2 }} gap="4">
        <Field.Root required invalid={errors.customer}>
          <Field.Label>
            {t(`${K}patient`)}
            <Field.RequiredIndicator />
          </Field.Label>
          <PickSearch<Customer>
            chosen={form.customerId ? { id: form.customerId, label: form.customerName || "…" } : null}
            onPick={(c) => set({ customerId: c.id, customerName: c.name })}
            onClear={patientFixed ? undefined : () => set({ customerId: "", customerName: "" })}
            search={searchCustomers}
            itemOf={(c) => ({ id: c.id, label: c.name, hint: c.phone })}
            queryKey="rx-patient"
            placeholder={t(`${K}patientSearch`)}
            ariaLabel={t(`${K}patient`)}
            empty={t(`${K}patientNone`)}
            changeLabel={t(`${K}patientChange`)}
            footer={(q) => (
              <Button size="xs" variant="plain" color="brand.fg" px="0" onClick={() => setAdding({ open: true, name: q })} data-testid="rx-patient-new-from">
                <UserPlusIcon />
                {t(`${K}patientNewFrom`, { q })}
              </Button>
            )}
            invalid={errors.customer}
            testId="rx-patient"
          />
          <Field.ErrorText>{t(`${K}required`)}</Field.ErrorText>
          {!form.customerId && !patientFixed && (
            <Button mt="1.5" size="xs" variant="ghost" alignSelf="start" onClick={() => setAdding({ open: true, name: "" })} data-testid="rx-patient-new">
              <UserPlusIcon />
              {t(`${K}patientNew`)}
            </Button>
          )}
        </Field.Root>
        <Field.Root required invalid={errors.doctor}>
          <Field.Label>
            {t(`${K}doctor`)}
            <Field.RequiredIndicator />
          </Field.Label>
          <Input value={form.doctor} onChange={(e) => set({ doctor: e.target.value })} data-testid="rx-doctor" />
          <Field.ErrorText>{t(`${K}required`)}</Field.ErrorText>
        </Field.Root>
      </SimpleGrid>
      <SimpleGrid columns={{ base: 2, md: 3 }} gap="4" mt="4">
        <Field.Root>
          <Field.Label>{t(`${K}age`)}</Field.Label>
          <InputGroup endElement={<Text textStyle="sm">{t(`${K}ageUnit`)}</Text>}>
            <Input inputMode="numeric" value={form.age} onChange={(e) => set({ age: e.target.value.replace(/\D/g, "").slice(0, 3) })} />
          </InputGroup>
        </Field.Root>
        <Field.Root>
          <Field.Label>{t(`${K}weight`)}</Field.Label>
          <Input value={form.weight} placeholder={t(`${K}weightPlaceholder`)} onChange={(e) => set({ weight: e.target.value })} />
        </Field.Root>
        <Field.Root gridColumn={{ base: "span 2", md: "auto" }}>
          <Field.Label>{t(`${K}allergy`)}</Field.Label>
          <Input value={form.allergy} placeholder={t(`${K}allergyNone`)} onChange={(e) => set({ allergy: e.target.value })} />
        </Field.Root>
      </SimpleGrid>
      <SimpleGrid columns={{ base: 1, md: 2 }} gap="4" mt="4">
        <Field.Root required>
          <Field.Label>
            {t(`${K}issued`)}
            <Field.RequiredIndicator />
          </Field.Label>
          <DatePicker
            value={toDateValue(form.issued)}
            onValueChange={({ iso }) => {
              const d = dateOf(iso);
              if (d) onChange(withIssued(form, d));
            }}
            label={t(`${K}issued`)}
          />
        </Field.Root>
        <Field.Root invalid={errors.until}>
          <Field.Label>{t(`${K}validTo`)}</Field.Label>
          <DatePicker
            value={toDateValue(form.until)}
            onValueChange={({ iso }) => {
              const d = dateOf(iso);
              if (d) set({ until: d, untilSet: true });
            }}
            label={t(`${K}validTo`)}
            invalid={errors.until}
          />
          {errors.until ? <Field.ErrorText>{t(`${K}validError`)}</Field.ErrorText> : <Field.HelperText>{t(`${K}validHint`)}</Field.HelperText>}
        </Field.Root>
      </SimpleGrid>
      {/* The dialog renders in a portal, but React still bubbles its submit
          through this tree into the prescription form: stop it here. */}
      <Box display="contents" onSubmit={(e) => e.stopPropagation()}>
        <CustomerDialog
          open={adding.open}
          onOpenChange={({ open }) => setAdding((a) => ({ ...a, open }))}
          initialName={adding.name}
          title={t(`${K}patientNewTitle`)}
          description={t(`${K}patientNewText`)}
          onSave={addPatient}
        />
      </Box>
    </FormPage.Section>
  );
}

const cols = { base: "1fr", md: "minmax(0, 2fr) minmax(0, 1fr) minmax(0, 2fr) auto" };

// LinesSection is "Obat": a medicine search that adds a line, then one line
// per medicine with the quantity (in its base unit) and the dosage as the
// doctor wrote it, and a remove button.
export function LinesSection({ form, errors, onChange }: SectionProps) {
  const { t } = useTranslation();
  const setLine = (key: number, c: Partial<FormLine>) => onChange({ ...form, lines: form.lines.map((l) => (l.key === key ? { ...l, ...c } : l)) });
  const next = Math.max(0, ...form.lines.map((l) => l.key)) + 1;
  return (
    <FormPage.Section id="lines" title={t(`${K}secLines`)} errors={lineErrors(errors)}>
      <Box mb="3">
        <PickSearch<Product>
          onPick={(p) => onChange(addProduct(form, { id: p.id, name: p.name, unit: p.units.find((u) => u.isBase)?.name || p.unit }))}
          search={searchProducts}
          itemOf={(p) => ({ id: p.id, label: p.name, hint: p.sku })}
          queryKey="rx-product"
          placeholder={t(`${K}addSearch`)}
          ariaLabel={t(`${K}addSearch`)}
          empty={t(`${K}noProduct`)}
          changeLabel=""
          testId="rx-line-search"
        />
      </Box>
      <Grid templateColumns={cols} gap="3" hideBelow="md" pb="2" borderBottomWidth="1px" borderColor="border">
        {(["medicine", "qty", "use"] as const).map((k) => (
          <Text key={k} textStyle="xs" fontWeight="semibold" color="ink.muted" textTransform="uppercase">
            {t(`${K}col.${k}`)}
          </Text>
        ))}
      </Grid>
      {form.lines.map((l, i) => {
        const e = errors.lines[l.key] ?? {};
        const n = i + 1;
        return (
          <Grid key={l.key} templateColumns={cols} gap="3" py="3" borderBottomWidth="1px" borderColor="border" data-testid={`rx-line-${n}`}>
            <Field.Root invalid={e.product}>
              {l.productId ? (
                <Box borderWidth="1px" borderColor="border" rounded="md" px="3" minH="10" display="flex" alignItems="center">
                  <Text textStyle="sm" truncate>
                    {l.productName || "…"}
                  </Text>
                </Box>
              ) : (
                <PickSearch<Product>
                  onPick={(p) =>
                    setLine(l.key, { productId: p.id, productName: p.name, unit: p.units.find((u) => u.isBase)?.name || p.unit })
                  }
                  search={searchProducts}
                  itemOf={(p) => ({ id: p.id, label: p.name, hint: p.sku })}
                  queryKey="rx-product"
                  placeholder={t(`${K}col.medicine`)}
                  ariaLabel={t(`${K}lineLabel`, { n, what: t(`${K}col.medicine`) })}
                  empty={t(`${K}noProduct`)}
                  changeLabel=""
                  invalid={e.product}
                  testId={`rx-line-${n}-product`}
                />
              )}
              <Field.ErrorText>{t(`${K}lineMedicine`)}</Field.ErrorText>
            </Field.Root>
            <Field.Root invalid={e.qty}>
              <InputGroup endElement={l.unit ? <Text textStyle="sm">{l.unit}</Text> : undefined}>
                <Input
                  inputMode="numeric"
                  value={l.qty}
                  aria-label={t(`${K}lineLabel`, { n, what: t(`${K}col.qty`) })}
                  onChange={(ev) => setLine(l.key, { qty: ev.target.value.replace(/\D/g, "").slice(0, 6) })}
                  data-testid={`rx-line-${n}-qty`}
                />
              </InputGroup>
              <Field.ErrorText>{t(`${K}lineQty`)}</Field.ErrorText>
            </Field.Root>
            <Input
              value={l.use}
              placeholder={t(`${K}usePlaceholder`)}
              aria-label={t(`${K}lineLabel`, { n, what: t(`${K}col.use`) })}
              onChange={(ev) => setLine(l.key, { use: ev.target.value })}
            />
            <IconButton
              variant="ghost"
              color="ink.muted"
              aria-label={t(`${K}removeLine`, { n })}
              disabled={form.lines.length === 1 && !l.productId}
              onClick={() => {
                const rest = form.lines.filter((x) => x.key !== l.key);
                onChange({ ...form, lines: rest.length ? rest : [emptyLine(next)] });
              }}
            >
              <icons.delete />
            </IconButton>
          </Grid>
        );
      })}
      <Box mt="3">
        <Button size="sm" variant="outline" onClick={() => onChange({ ...form, lines: [...form.lines, emptyLine(next)] })} data-testid="rx-add-line">
          <icons.add />
          {t(`${K}addLine`)}
        </Button>
        {errors.noLines && (
          <Text textStyle="sm" color="red.fg" mt="2">
            {t(`${K}noLines`)}
          </Text>
        )}
      </Box>
    </FormPage.Section>
  );
}

// MoreSection: the service fee the cashier adds when it is filled, and a note.
export function MoreSection({ form, onChange }: SectionProps) {
  const { t } = useTranslation();
  return (
    <FormPage.Section id="more" title={t(`${K}secMore`)}>
      <SimpleGrid columns={{ base: 1, md: 2 }} gap="4">
        <Field.Root>
          <Field.Label>{t(`${K}fee`)}</Field.Label>
          <MoneyInput value={form.fee} onValueChange={({ value }) => onChange({ ...form, fee: value })} />
          <Field.HelperText>{t(`${K}feeHint`)}</Field.HelperText>
        </Field.Root>
        <Field.Root>
          <Field.Label>{t(`${K}note`)}</Field.Label>
          <Textarea rows={2} value={form.note} onChange={(e) => onChange({ ...form, note: e.target.value })} />
        </Field.Root>
      </SimpleGrid>
    </FormPage.Section>
  );
}
