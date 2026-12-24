import { Button, chakra, CloseButton, Dialog, Flex, HStack, Kbd, Portal, Stack, Text } from "@chakra-ui/react";
import { formatShortDate, SearchInput } from "@wargasipil/san-ui-kit";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { CheckIcon, FileTextIcon, PlusIcon, PrinterIcon, SendIcon, UserIcon, UserPlusIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Customer } from "@gen/customer_iface/v1/customer_pb";
import { PaymentSource, type Sale, TenderMethod } from "@gen/pos_iface/v1/sale_pb";

import { useAuth } from "../../../lib/auth";
import { notify } from "../../../lib/notify";
import { canCreateCustomer } from "../../../lib/roles";
import { ymdOfIso } from "../../credit/model";
import { type CustForm, CustomerDialog as CustomerFormDialog } from "../../customers/parts/CustomerDialog";
import { useCreateCustomer } from "../../customers/queries";
import { leftOf } from "../../../lib/rx";
import { useLang } from "../../suppliers/format";
import { newCustomerPrefill } from "../model/newCustomer";
import { searchCustomers, useActiveRx } from "../queries";
import { K, money } from "../words";

function useDebounced(text: string) {
  const [v, setV] = useState(text);
  useEffect(() => {
    const h = setTimeout(() => setV(text.trim()), 250);
    return () => clearTimeout(h);
  }, [text]);
  return v;
}

export interface CustomerDialogProps {
  open: boolean;
  onClose(): void;
  onPick(c: Customer | null): void;
}

// CustomerDialog picks who buys (F4): a server search by name or phone, or
// "Tanpa pelanggan (umum)", or "+ Pelanggan baru" (card CU1): the customer
// form (the Pelanggan page's, imported as CustomerFormDialog) opens in its
// place, pre-filled from the search, and the new customer is picked. Cancel
// brings the picker back with the search kept.
export function CustomerDialog({ open, onClose, onPick }: CustomerDialogProps) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const create = useCreateCustomer();
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState(false);
  const query = useDebounced(q);
  const found = useQuery({
    queryKey: ["pos", "customers", query],
    queryFn: () => searchCustomers(query),
    enabled: open,
    placeholderData: keepPreviousData,
  });
  const pick = (c: Customer | null) => {
    onPick(c);
    setQ("");
    onClose();
  };
  const prefill = newCustomerPrefill(q);
  const addCustomer = async (form: CustForm) => {
    const made = await create.mutateAsync(form);
    notify(t(`${K}pickNewAdded`, { name: made.name }), "success");
    setAdding(false);
    pick(made);
  };
  return (
    <>
    <Dialog.Root open={open && !adding} onOpenChange={({ open: o }) => !o && onClose()} placement="center">
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content data-testid="pos-customer-dialog">
            <Dialog.Header>
              <Dialog.Title>{t(`${K}pickCustomer`)}</Dialog.Title>
            </Dialog.Header>
            <Dialog.Body>
              <SearchInput value={q} onValueChange={({ value }) => setQ(value)} placeholder={t(`${K}pickSearch`)} aria-label={t(`${K}pickSearch`)} autoFocus />
              {canCreateCustomer(user?.role) && (
                <Button mt="2" size="sm" variant="outline" w="full" onClick={() => setAdding(true)} data-testid="pos-customer-new">
                  <UserPlusIcon />
                  {t(`${K}pickNew`)}
                </Button>
              )}
              <Stack gap="1" mt="3">
                <Button variant="ghost" justifyContent="start" onClick={() => pick(null)} data-testid="pick-none">
                  <UserIcon />
                  {t(`${K}pickNone`)}
                </Button>
                {(found.data ?? []).map((c) => (
                  <Button key={c.id} variant="ghost" justifyContent="start" h="auto" py="2" onClick={() => pick(c)} data-testid={`pick-${c.id}`}>
                    <Stack gap="0" align="start" textAlign="start">
                      <Text fontWeight="semibold">{c.name}</Text>
                      <Text textStyle="xs" color="ink.muted" fontWeight="normal">
                        {c.phone || "—"}
                      </Text>
                    </Stack>
                  </Button>
                ))}
                {found.data && found.data.length === 0 && (
                  <Text color="ink.muted" textStyle="sm" py="2">
                    {t(`${K}pickEmpty`)}
                  </Text>
                )}
              </Stack>
            </Dialog.Body>
            <Dialog.CloseTrigger asChild>
              <CloseButton size="sm" aria-label={t(`${K}close`)} />
            </Dialog.CloseTrigger>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
    <CustomerFormDialog
      open={open && adding}
      onOpenChange={({ open: o }) => !o && setAdding(false)}
      initialName={prefill.name}
      initialPhone={prefill.phone}
      title={t(`${K}pickNew`)}
      description={t(`${K}pickNewDescription`)}
      onSave={addCustomer}
    />
    </>
  );
}

export interface RxDialogProps {
  open: boolean;
  customerId: string;
  customerName: string;
  // waiting: the product whose add waits for a prescription ("" = attached by hand).
  waiting: string;
  productName(id: string): string;
  onClose(): void;
  onPick(id: string): void;
  onCreate(): void;
}

// RxDialog attaches a prescription to the sale (F5): the active ones (the
// customer's own when a customer is picked) with the doctor, the date and
// what is left to give; or Buat resep baru, which keeps the cart.
export function RxDialog({ open, customerId, customerName, waiting, productName, onClose, onPick, onCreate }: RxDialogProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const [q, setQ] = useState("");
  const query = useDebounced(q);
  const list = useActiveRx(customerId, query, open);
  const day = (iso: string) => {
    const d = ymdOfIso(iso);
    return d ? formatShortDate(d, lang) : "—";
  };
  return (
    <Dialog.Root open={open} onOpenChange={({ open: o }) => !o && onClose()} placement="center">
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content data-testid="pos-rx-dialog">
            <Dialog.Header>
              <Dialog.Title>{t(`${K}pickRx`)}</Dialog.Title>
            </Dialog.Header>
            <Dialog.Body>
              <Text textStyle="sm" color="ink.muted" mb="3">
                {waiting ? t(`${K}pickRxWaiting`, { name: waiting }) : customerId ? t(`${K}pickRxFor`, { name: customerName }) : t(`${K}pickRxAll`)}
              </Text>
              <SearchInput value={q} onValueChange={({ value }) => setQ(value)} placeholder={t("v2.pos.rxSearch")} aria-label={t("v2.pos.rxSearch")} />
              <Stack gap="1" mt="3">
                {(list.data ?? []).map((r) => {
                  const left = leftOf(r.items);
                  return (
                    <Button key={r.id} variant="ghost" justifyContent="start" h="auto" py="2" onClick={() => onPick(r.id)} data-testid={`pick-rx-${r.rxNo}`}>
                      <FileTextIcon />
                      <Stack gap="0" align="start" textAlign="start" minW="0">
                        <Text fontWeight="semibold">
                          {r.rxNo} · {r.customerName || "—"}
                        </Text>
                        <Text textStyle="xs" color="ink.muted" fontWeight="normal" truncate maxW="sm">
                          {t(`${K}pickRxLine`, { doctor: r.issuerName, date: day(r.issuedAt), n: left.length })}
                          {left.length > 0 && ` · ${left.map((l) => productName(l.productId)).join(", ")}`}
                        </Text>
                      </Stack>
                    </Button>
                  );
                })}
                {list.data && list.data.length === 0 && (
                  <Text color="ink.muted" textStyle="sm" py="2">
                    {t(`${K}pickRxEmpty`)}
                  </Text>
                )}
              </Stack>
            </Dialog.Body>
            <Dialog.Footer>
              <Button variant="outline" onClick={onCreate} data-testid="pos-rx-new">
                <PlusIcon />
                {t(`${K}rxNew`)}
              </Button>
            </Dialog.Footer>
            <Dialog.CloseTrigger asChild>
              <CloseButton size="sm" aria-label={t(`${K}close`)} />
            </Dialog.CloseTrigger>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}

export interface DoneDialogProps {
  sale: Sale | null;
  customer: string;
  printing: boolean;
  onPrint(): void;
  onWa(): void;
  onNext(): void;
}

// DoneDialog is the result window after Selesai (F8): the number, the
// customer and time, the total, what was paid and the change big in green
// (or what is still owed on a Tempo sale), then Cetak struk, Kirim WA and
// the solid Transaksi baru, which Enter presses.
export function DoneDialog({ sale, customer, printing, onPrint, onWa, onNext }: DoneDialogProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const nextRef = useRef<HTMLButtonElement>(null);
  const when = sale ? new Date(Number(sale.completedAt || sale.createdAt) * 1000) : null;
  const time = when ? `${String(when.getHours()).padStart(2, "0")}:${String(when.getMinutes()).padStart(2, "0")}` : "";
  // A split bill (Bagi bayar) with a cash part gives change like a cash sale.
  const cash = sale?.paymentSource === PaymentSource.CASH || (sale?.paymentSource === PaymentSource.SPLIT && sale.tenders.some((x) => x.method === TenderMethod.CASH));
  const change = sale && cash ? sale.paidAmount - (sale.isCredit ? sale.downPayment : sale.total) : 0n;
  const due = sale?.isCredit ? ymdOfIso(sale.dueDate) : null;
  const stats = sale
    ? [
        { id: "total", label: t(`${K}doneTotal`), value: money(sale.total, lang) },
        sale.isCredit
          ? { id: "owed", label: t(`${K}doneOwed`, { date: due ? formatShortDate(due, lang) : "" }), value: money(sale.outstanding, lang) }
          : { id: "paid", label: cash ? t(`${K}donePaidCash`) : t(`${K}donePaidOther`), value: money(sale.paidAmount || sale.total, lang) },
      ]
    : [];
  return (
    <Dialog.Root open={sale !== null} onOpenChange={({ open }) => !open && onNext()} placement="center" size="lg" initialFocusEl={() => nextRef.current}>
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content data-testid="pos-done">
            <Dialog.Body py="8" textAlign="center">
              {sale && (
                <Stack gap="5" align="center">
                  <chakra.span display="flex" alignItems="center" justifyContent="center" boxSize="16" rounded="full" bg="green.subtle" color="green.fg">
                    <CheckIcon size={30} />
                  </chakra.span>
                  <Stack gap="1">
                    <Dialog.Title textStyle="xl">{t(`${K}doneTitle`)}</Dialog.Title>
                    <Text textStyle="sm" color="ink.muted">
                      {[sale.saleNo, customer || t(`${K}walkIn`), time].filter(Boolean).join(" · ")}
                    </Text>
                  </Stack>
                  <Flex gap={{ base: "5", md: "10" }} justify="center" align="end" wrap="wrap">
                    {stats.map((s) => (
                      <Stack key={s.id} gap="0.5">
                        <Text textStyle="xs" color="ink.muted">
                          {s.label}
                        </Text>
                        <Text textStyle="2xl" fontWeight="bold" fontVariantNumeric="tabular-nums" color={s.id === "owed" ? "orange.fg" : undefined}>
                          {s.value}
                        </Text>
                      </Stack>
                    ))}
                    {cash && (
                      <Stack gap="0.5">
                        <Text textStyle="xs" color="ink.muted">
                          {t(`${K}changeDue`)}
                        </Text>
                        <Text textStyle="4xl" fontWeight="bold" color="green.fg" fontVariantNumeric="tabular-nums" data-testid="pos-done-change">
                          {money(change > 0n ? change : 0n, lang)}
                        </Text>
                      </Stack>
                    )}
                  </Flex>
                  <HStack gap="2" wrap="wrap" justify="center">
                    <Button variant="outline" onClick={onPrint} loading={printing} data-testid="pos-print">
                      <PrinterIcon />
                      {t(`${K}donePrint`)}
                    </Button>
                    <Button variant="outline" onClick={onWa} data-testid="pos-wa">
                      <SendIcon />
                      {t(`${K}doneWa`)}
                    </Button>
                    <Button colorPalette="brand" ref={nextRef} onClick={onNext} data-testid="pos-next">
                      <PlusIcon />
                      {t(`${K}doneNext`)}
                      <Kbd size="sm" variant="plain" color="brand.contrast" opacity={0.8}>
                        Enter
                      </Kbd>
                    </Button>
                  </HStack>
                </Stack>
              )}
            </Dialog.Body>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}
