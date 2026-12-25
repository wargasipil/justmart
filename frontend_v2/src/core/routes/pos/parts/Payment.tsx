import { Box, Button, Collapsible, Field, Flex, Grid, Group, HStack, SimpleGrid, Stack, Text } from "@chakra-ui/react";
import { DatePicker, formatMoney, fromIsoDate, MoneyInput, todayOf, toDateValue } from "@wargasipil/san-ui-kit";
import { BanknoteIcon, CalendarClockIcon, ChevronDownIcon, QrCodeIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { creditOwed, type FieldError } from "../../credit/model";
import { useLang } from "../../suppliers/format";
import { type DiscountType, type PayMode, quickAmounts } from "../model/cart";
import type { Mode, PosPayment } from "../usePosPayment";
import { K, money } from "../words";

const E = "v2.credit.";

// CashBox: what the customer hands over, typed or picked from the quick
// amounts (exact, then round amounts), and the change in green.
function CashBox({ pay, due }: { pay: PosPayment; due: number }) {
  const { t } = useTranslation();
  const lang = useLang();
  const change = pay.paid !== null ? pay.paid - due : -1;
  return (
    <>
      <Field.Root mt="3" gap="1" invalid={!!pay.creditErrors.paid}>
        <Field.Label color="ink.muted" fontWeight="normal">
          {t(`${K}paid`)}
        </Field.Label>
        <MoneyInput value={pay.paid} onValueChange={({ value }) => pay.setPaid(value)} size="lg" data-testid="pos-paid" />
      </Field.Root>
      <SimpleGrid columns={4} gap="2" mt="2">
        {[due, ...quickAmounts(due)].map((v, i) => (
          <Button key={`${i}-${v}`} size="sm" variant="outline" disabled={due === 0} onClick={() => pay.setPaid(v)} data-testid={`quick-${i}`}>
            {i === 0 ? t(`${K}exact`) : formatMoney(v, lang, { currency: "" })}
          </Button>
        ))}
      </SimpleGrid>
      <Flex justify="space-between" mt="3" fontWeight="semibold">
        <Text>{t(`${K}changeDue`)}</Text>
        <Text color={change >= 0 ? "green.fg" : "ink.muted"} fontVariantNumeric="tabular-nums" data-testid="pos-change">
          {change >= 0 ? money(change, lang) : "—"}
        </Text>
      </Flex>
    </>
  );
}

function ModeButtons<T extends string>({ items, value, onChange, label }: { items: { value: T; label: string; icon?: ReactNode }[]; value: T; onChange(v: T): void; label: string }) {
  return (
    <Grid templateColumns={`repeat(${items.length}, 1fr)`} gap="2" role="group" aria-label={label}>
      {items.map((m) => (
        <Button
          key={m.value}
          variant={value === m.value ? "subtle" : "outline"}
          colorPalette={value === m.value ? "brand" : "gray"}
          borderColor={value === m.value ? "brand.solid" : undefined}
          aria-pressed={value === m.value}
          onClick={() => onChange(m.value)}
          data-testid={`pay-${m.value}`}
        >
          {m.icon}
          {m.label}
        </Button>
      ))}
    </Grid>
  );
}

// PaymentBox is how the sale is paid: Tunai, Non-tunai (QRIS, debit,
// transfer: settled outside the app) or Tempo (pay later: a customer, a due
// date and an optional down payment, paid cash or non-cash).
export function PaymentBox({ pay }: { pay: PosPayment }) {
  const { t } = useTranslation();
  const lang = useLang();
  const say = (e?: FieldError) => (e ? t(`${E}err.${e.key}`, e.vars ?? {}) : undefined);
  const modes: { value: Mode; label: string; icon: ReactNode }[] = [
    { value: "cash", label: t(`${K}payCash`), icon: <BanknoteIcon /> },
    { value: "nonCash", label: t(`${K}payNonCash`), icon: <QrCodeIcon /> },
    { value: "credit", label: t(`${K}payCredit`), icon: <CalendarClockIcon /> },
  ];
  const e = pay.creditErrors;
  // a down payment of the total or more: said in full width, with the way out
  const tooHigh = e.downPayment?.key === "downPaymentTooHigh";
  return (
    <Box data-testid="pos-payment">
      <ModeButtons<Mode> items={modes} value={pay.mode} onChange={pay.setMode} label={t(`${K}payLabel`)} />
      {pay.mode === "cash" && <CashBox pay={pay} due={pay.total} />}
      {pay.mode === "nonCash" && (
        <Text mt="3" textStyle="sm" color="ink.muted">
          {t(`${K}nonCashNote`)}
        </Text>
      )}
      {pay.credit && (
        <Stack gap="3" mt="3" data-testid="pos-credit">
          {e.customer && (
            <Text textStyle="sm" color="red.fg">
              {say(e.customer)}
            </Text>
          )}
          {e.total && (
            <Text textStyle="sm" color="red.fg" data-testid="pos-credit-zero">
              {say(e.total)}
            </Text>
          )}
          <SimpleGrid columns={2} gap="3">
            <Field.Root required invalid={!!e.dueDate} gap="1">
              <Field.Label color="ink.muted" fontWeight="normal">
                {t(`${K}dueDate`)}
              </Field.Label>
              <DatePicker
                value={pay.dueDate ? toDateValue(pay.dueDate) : null}
                onValueChange={({ iso }) => pay.setDueDate(iso ? fromIsoDate(iso) : null)}
                min={toDateValue(todayOf())}
                label={t(`${K}dueDate`)}
                invalid={!!e.dueDate}
              />
              <Field.ErrorText>{say(e.dueDate)}</Field.ErrorText>
            </Field.Root>
            <Field.Root invalid={!!e.downPayment} gap="1">
              <Field.Label color="ink.muted" fontWeight="normal">
                {t(`${K}downPayment`)}
              </Field.Label>
              <MoneyInput value={pay.downPayment} onValueChange={({ value }) => pay.setDownPayment(value)} data-testid="pos-down" />
              {!tooHigh && <Field.ErrorText data-testid="pos-down-error">{say(e.downPayment)}</Field.ErrorText>}
            </Field.Root>
          </SimpleGrid>
          {tooHigh && (
            <Stack gap="2" align="flex-start" data-testid="pos-down-error">
              <Text textStyle="sm" color="red.fg">
                {say(e.downPayment)}
              </Text>
              <Button size="sm" variant="outline" onClick={pay.payInFull} data-testid="pos-pay-full">
                {t(`${K}payInFull`)}
              </Button>
            </Stack>
          )}
          <Flex justify="space-between" textStyle="sm">
            <Text color="ink.muted">{t(`${K}owed`)}</Text>
            <Text fontWeight="semibold" color="orange.fg" fontVariantNumeric="tabular-nums" data-testid="pos-owed">
              {money(creditOwed({ total: pay.total, downPayment: pay.downPayment }), lang)}
            </Text>
          </Flex>
          {(pay.downPayment ?? 0) > 0 && !tooHigh && (
            <>
              <ModeButtons<PayMode>
                items={[
                  { value: "cash", label: t(`${K}payCash`) },
                  { value: "nonCash", label: t(`${K}payNonCash`) },
                ]}
                value={pay.downMode}
                onChange={pay.setDownMode}
                label={t(`${K}downPaidBy`)}
              />
              {pay.downMode === "cash" && <CashBox pay={pay} due={pay.downPayment ?? 0} />}
            </>
          )}
        </Stack>
      )}
    </Box>
  );
}

// Extras: the cart discount (Rp or %) and the service fee (biaya jasa;
// pharmacy, prefilled by an attached prescription). Folded while unused;
// each commits when the field is left.
export function Extras({ pay, pharmacy }: { pay: PosPayment; pharmacy: boolean }) {
  const { t } = useTranslation();
  const used = (pay.disc.value ?? 0) > 0 || (pay.fee ?? 0) > 0;
  const setType = (type: DiscountType) => {
    pay.setDisc({ type, value: pay.disc.value });
    void pay.commitDiscount(type, pay.disc.value);
  };
  return (
    <Collapsible.Root defaultOpen={used}>
      <Collapsible.Trigger asChild>
        <Button size="xs" variant="plain" color="brand.fg" px="0" data-testid="pos-extras">
          {t(pharmacy ? `${K}extrasRx` : `${K}extras`)}
          <ChevronDownIcon />
        </Button>
      </Collapsible.Trigger>
      <Collapsible.Content>
        <SimpleGrid columns={pharmacy ? 2 : 1} gap="3" mt="2">
          <Field.Root gap="1">
            <Field.Label color="ink.muted" fontWeight="normal">
              {t(`${K}cartDiscount`)}
            </Field.Label>
            <HStack gap="1">
              <Group attached>
                {(["FIXED", "PERCENT"] as const).map((v) => (
                  <Button key={v} size="sm" variant={pay.disc.type === v ? "subtle" : "outline"} colorPalette={pay.disc.type === v ? "brand" : "gray"} onClick={() => setType(v)}>
                    {v === "FIXED" ? "Rp" : "%"}
                  </Button>
                ))}
              </Group>
              <MoneyInput
                size="sm"
                value={pay.disc.value}
                onValueChange={({ value }) => pay.setDisc({ type: pay.disc.type, value })}
                onBlur={() => void pay.commitDiscount(pay.disc.type, pay.disc.value)}
                data-testid="pos-cart-discount"
              />
            </HStack>
          </Field.Root>
          {pharmacy && (
            <Field.Root gap="1">
              <Field.Label color="ink.muted" fontWeight="normal">
                {t(`${K}fee`)}
              </Field.Label>
              <MoneyInput size="sm" value={pay.fee} onValueChange={({ value }) => pay.setFee(value)} onBlur={() => void pay.commitFee(pay.fee)} data-testid="pos-fee" />
            </Field.Root>
          )}
        </SimpleGrid>
      </Collapsible.Content>
    </Collapsible.Root>
  );
}
