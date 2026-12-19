import { Box, Button, chakra, Dialog, Flex, HStack, IconButton, Portal, SimpleGrid, Stack, Text } from "@chakra-ui/react";
import { FormDialog, MoneyInput } from "@wargasipil/san-ui-kit";
import { MinusIcon, PlusIcon, XIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Sale } from "@gen/pos_iface/v1/sale_pb";
import type { DiningTable, TableArea } from "@gen/pos_iface/v1/table_pb";

import { money } from "../../../../core/routes/pos/words";
import { useTillShift } from "../../../../core/routes/shifts/queries";
import { useLang } from "../../../../core/routes/suppliers/format";
import { Methods } from "../../kasir/parts/PayBlock";
import { type Method, methodOf } from "../../kasir/model";
import { MT, usePayBill } from "../queries";

// GuestStepper: − N + (guests at a table).
export function GuestStepper({ value, onChange, testId = "guests" }: { value: number; onChange(n: number): void; testId?: string }) {
  const { t } = useTranslation();
  return (
    <HStack gap="3">
      <IconButton variant="outline" aria-label={t(`${MT}fewer`)} onClick={() => onChange(Math.max(0, value - 1))} data-testid={`${testId}-minus`}>
        <MinusIcon />
      </IconButton>
      <Text fontWeight="bold" textStyle="2xl" minW="10" textAlign="center" fontVariantNumeric="tabular-nums" data-testid={`${testId}-value`}>
        {value}
      </Text>
      <IconButton variant="outline" aria-label={t(`${MT}more`)} onClick={() => onChange(Math.min(200, value + 1))} data-testid={`${testId}-plus`}>
        <PlusIcon />
      </IconButton>
      <Text color="ink.muted">{t(`${MT}people`)}</Text>
    </HStack>
  );
}

// GuestsDialog: open a free table ("Buka meja 4", how many guests) or change
// a taken table's guests.
export function GuestsDialog({ table, mode, onClose, onSubmit }: { table: DiningTable | null; mode: "open" | "change"; onClose(): void; onSubmit(n: number): Promise<boolean> }) {
  const { t } = useTranslation();
  const [n, setN] = useState(2);
  useEffect(() => {
    if (table) setN(mode === "change" ? table.guestCount : Math.max(1, Math.min(table.seats || 2, 2)));
  }, [table, mode]);
  return (
    <FormDialog
      open={table !== null}
      onOpenChange={({ open }) => !open && onClose()}
      title={t(mode === "open" ? `${MT}openTitle` : `${MT}changeGuests`, { name: table?.name ?? "" })}
      description={mode === "open" ? t(`${MT}openText`) : undefined}
      saveLabel={t(mode === "open" ? `${MT}openSave` : "common.save")}
      cancelLabel={t("common.cancel")}
      size="sm"
      onSubmit={() => onSubmit(n)}
      data-testid="guests-dialog"
    >
      <GuestStepper value={n} onChange={setN} />
    </FormDialog>
  );
}

// PickTableDialog: Pindah meja (to a free table) or Gabung meja (with a
// taken one), the floor's tables by area.
export function PickTableDialog({
  open,
  mode,
  from,
  areas,
  tables,
  onClose,
  onPick,
}: {
  open: boolean;
  mode: "move" | "merge";
  from: DiningTable | null;
  areas: readonly TableArea[];
  tables: readonly DiningTable[];
  onClose(): void;
  onPick(t: DiningTable): void;
}) {
  const { t } = useTranslation();
  const lang = useLang();
  const fits = (x: DiningTable) => x.id !== from?.id && (mode === "move" ? x.billCount === 0 : x.billCount > 0);
  return (
    <Dialog.Root open={open} onOpenChange={({ open: o }) => !o && onClose()} size={{ base: "full", md: "md" }} placement="center">
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content data-testid={`pick-${mode}`}>
            <Dialog.Header>
              <Stack gap="0.5">
                <Dialog.Title>{t(mode === "move" ? `${MT}moveTitle` : `${MT}mergeTitle`, { name: from?.name ?? "" })}</Dialog.Title>
                <Text textStyle="sm" color="ink.muted">
                  {t(mode === "move" ? `${MT}moveText` : `${MT}mergeText`, { name: from?.name ?? "" })}
                </Text>
              </Stack>
            </Dialog.Header>
            <Dialog.Body>
              <Stack gap="4">
                {areas.map((a) => {
                  const list = tables.filter((x) => x.areaId === a.id && fits(x));
                  if (list.length === 0) return null;
                  return (
                    <Box key={a.id}>
                      <Text textStyle="xs" fontWeight="semibold" color="ink.muted" mb="2">
                        {a.name}
                      </Text>
                      <SimpleGrid columns={{ base: 3, md: 4 }} gap="2">
                        {list.map((x) => (
                          <chakra.button
                            key={x.id}
                            type="button"
                            p="2.5"
                            rounded="lg"
                            borderWidth="1px"
                            borderColor={x.billCount > 0 ? "brand.solid" : "border"}
                            textAlign="start"
                            _hover={{ bg: "bg.muted" }}
                            onClick={() => onPick(x)}
                            data-testid={`pick-table-${x.name}`}
                          >
                            <Text fontWeight="bold">{x.name}</Text>
                            <Text textStyle="xs" color="ink.muted">
                              {x.billCount > 0 ? money(x.total, lang) : t(`${MT}seats`, { n: x.seats })}
                            </Text>
                          </chakra.button>
                        ))}
                      </SimpleGrid>
                    </Box>
                  );
                })}
                {!tables.some(fits) && <Text color="ink.muted">{t(mode === "move" ? `${MT}noFree` : `${MT}noTaken`)}</Text>}
              </Stack>
            </Dialog.Body>
            <Dialog.Footer>
              <Button variant="outline" onClick={onClose}>
                {t("common.cancel")}
              </Button>
            </Dialog.Footer>
            <Dialog.CloseTrigger asChild>
              <IconButton variant="ghost" size="sm" aria-label={t("common.close")}>
                <XIcon />
              </IconButton>
            </Dialog.CloseTrigger>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}

// PayDialog: pay a bill (or the next part of a Bagi rata bill) with ONE
// method: Tunai with the cash handed over and the change, QRIS or Kartu.
// Stamped with this PC's open drawer shift (Buka kasir, card R4).
export function PayDialog({ bill, tableName, onClose, onPaid }: { bill: Sale | null; tableName: string; onClose(): void; onPaid(done: { completed: boolean; change: bigint }): void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const shiftQ = useTillShift();
  const pay = usePayBill();
  const [method, setMethod] = useState<Method>("cash");
  const [received, setReceived] = useState<number | null>(null);
  useEffect(() => {
    setMethod("cash");
    setReceived(null);
  }, [bill?.id]);
  const part = (bill?.splitParts ?? 0) > 0;
  const amount = Number(part ? (bill?.nextPartAmount ?? 0n) : (bill?.total ?? 0n));
  const short = method === "cash" && received !== null && received < amount;
  const change = method === "cash" && received !== null && received >= amount ? received - amount : 0;
  const quick = [amount, Math.ceil(amount / 50_000) * 50_000, Math.ceil(amount / 100_000) * 100_000].filter((v, i, a) => v > 0 && a.indexOf(v) === i);
  return (
    <FormDialog
      open={bill !== null}
      onOpenChange={({ open }) => !open && onClose()}
      title={part ? t(`${MT}payPartTitle`, { n: (bill?.partsPaid ?? 0) + 1, of: bill?.splitParts ?? 0, name: tableName }) : t(`${MT}payTitle`, { name: tableName })}
      saveLabel={t(`${MT}payNow`, { amount: money(amount, lang) })}
      cancelLabel={t("common.cancel")}
      size="sm"
      onSubmit={async () => {
        if (!bill || short) return false;
        try {
          const r = await pay.mutateAsync({
            saleId: bill.id,
            part,
            method: methodOf(method),
            amount: BigInt(amount),
            received: method === "cash" && received !== null ? BigInt(received) : 0n,
            shiftId: shiftQ.data?.shift?.id ?? "",
          });
          onPaid({ completed: r.completed, change: r.change });
          return true;
        } catch {
          return false;
        }
      }}
      data-testid="pay-dialog"
    >
      <Stack gap="4">
        <Box textAlign="center" bg="bg.muted" rounded="lg" p="3">
          <Text textStyle="sm" color="ink.muted">
            {t(part ? `${MT}partAmount` : `${MT}total`)}
          </Text>
          <Text fontWeight="bold" textStyle="3xl" fontVariantNumeric="tabular-nums" data-testid="pay-amount">
            {money(amount, lang)}
          </Text>
        </Box>
        <Methods value={method} onChange={setMethod} />
        {method === "cash" && (
          <Stack gap="2">
            <MoneyInput value={received} onValueChange={({ value }) => setReceived(value)} placeholder={t(`${MT}received`)} aria-label={t(`${MT}received`)} data-testid="pay-received" />
            <Flex gap="2" wrap="wrap">
              {quick.map((v, i) => (
                <Button key={v} size="xs" variant="outline" onClick={() => setReceived(v)} data-testid={i === 0 ? "pay-exact" : undefined}>
                  {i === 0 ? t(`${MT}exact`) : money(v, lang)}
                </Button>
              ))}
            </Flex>
            <Flex justify="space-between" textStyle="sm">
              <Text color="ink.muted">{t(`${MT}change`)}</Text>
              <Text fontWeight="semibold" color={short ? "fg.error" : undefined} data-testid="pay-change">
                {short ? t(`${MT}short`) : money(change, lang)}
              </Text>
            </Flex>
          </Stack>
        )}
      </Stack>
    </FormDialog>
  );
}

// PreBillDialog: "Cetak bill", the bill to show the guests before they pay,
// printed by the browser (the ESC/POS pre-bill comes with the kitchen
// printers, card R8).
export function PreBillDialog({ bill, tableName, shop, onClose }: { bill: Sale | null; tableName: string; shop: string; onClose(): void }) {
  const { t } = useTranslation();
  const lang = useLang();
  return (
    <Dialog.Root open={bill !== null} onOpenChange={({ open }) => !open && onClose()} size="sm" placement="center">
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content data-testid="prebill">
            <Dialog.Header>
              <Dialog.Title>{t(`${MT}printBill`)}</Dialog.Title>
            </Dialog.Header>
            <Dialog.Body>
              {bill && (
                <Stack gap="1" fontFamily="mono" textStyle="sm" id="justmart-prebill">
                  <Text fontWeight="bold" textAlign="center">
                    {shop}
                  </Text>
                  <Text textAlign="center">
                    {t(`${MT}tableTitle`, { name: tableName })}
                    {bill.billLabel ? ` · ${t(`${MT}bill`, { label: bill.billLabel })}` : ""}
                  </Text>
                  {bill.items.map((it) => (
                    <Flex key={it.id} justify="space-between" gap="2">
                      <Text>
                        {it.qty}× {it.productName}
                      </Text>
                      <Text>{money(it.lineTotal, lang)}</Text>
                    </Flex>
                  ))}
                  {bill.serviceCharge > 0n && (
                    <Flex justify="space-between">
                      <Text>{t(`${MT}service`, { rate: (bill.serviceChargeBp / 100).toLocaleString(lang === "en" ? "en" : "id") })}</Text>
                      <Text>{money(bill.serviceCharge, lang)}</Text>
                    </Flex>
                  )}
                  <Flex justify="space-between" fontWeight="bold" borderTopWidth="1px" borderStyle="dashed" pt="1">
                    <Text>{t(`${MT}total`)}</Text>
                    <Text>{money(bill.total, lang)}</Text>
                  </Flex>
                </Stack>
              )}
            </Dialog.Body>
            <Dialog.Footer>
              <Button variant="outline" onClick={onClose}>
                {t("common.close")}
              </Button>
              <Button colorPalette="brand" onClick={() => window.print()} data-testid="prebill-print">
                {t(`${MT}print`)}
              </Button>
            </Dialog.Footer>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}
