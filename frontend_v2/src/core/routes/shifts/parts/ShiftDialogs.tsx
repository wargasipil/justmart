import { Box, Button, CloseButton, Dialog, Field, Flex, Grid, HStack, Input, Portal, SegmentGroup, Stack, Text, useBreakpointValue } from "@chakra-ui/react";
import { MoneyInput } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { ArrowDownLeftIcon, ArrowUpRightIcon, LockIcon, LockOpenIcon } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Shift } from "@gen/pos_iface/v1/shift_pb";

import { serverFieldError } from "../../../lib/formErrors";
import { useLang } from "../../suppliers/format";
import { countLines, countTotal, counted, DENOMINATIONS, differenceTone, emptyCount, type CountDraft } from "../model";
import { useCashMove, useCloseShift, useOpenShift } from "../queries";
import { clock, day, K, money, signed } from "../words";

// The three shift windows of mockup resto_shift_1: Buka kasir, Kas masuk /
// keluar, Tutup kasir. Centred windows on a wide screen, the whole screen on
// a phone; one solid main action each.

function Frame({
  open,
  title,
  sub,
  onClose,
  children,
  footer,
  testId,
}: {
  open: boolean;
  title: string;
  sub: string;
  onClose(): void;
  children: ReactNode;
  footer: ReactNode;
  testId: string;
}) {
  const phone = useBreakpointValue({ base: true, md: false }, { ssr: false }) ?? false;
  return (
    <Dialog.Root open={open} onOpenChange={({ open: o }) => !o && onClose()} placement="center" size={phone ? "full" : "sm"}>
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content data-testid={testId}>
            <Dialog.Header borderBottomWidth="1px" borderColor="border" pb="3">
              <Stack gap="0">
                <Dialog.Title>{title}</Dialog.Title>
                <Text textStyle="sm" color="ink.muted">
                  {sub}
                </Text>
              </Stack>
            </Dialog.Header>
            <Dialog.CloseTrigger asChild>
              <CloseButton size="sm" />
            </Dialog.CloseTrigger>
            <Dialog.Body pt="4">{children}</Dialog.Body>
            <Dialog.Footer borderTopWidth="1px" borderColor="border" pt="3">
              {footer}
            </Dialog.Footer>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}

const fail = (err: unknown) => notify(serverFieldError(err).message, "error");

// ---- Buka kasir ----

export interface OpenShiftDialogProps {
  open: boolean;
  drawerId: string;
  drawerName: string;
  who: string;
  last?: Shift;
  // "Nanti": close the window (the till) or leave (a blocked till).
  onLater(): void;
  onOpened(s: Shift): void;
}

export function OpenShiftDialog({ open, drawerId, drawerName, who, last, onLater, onOpened }: OpenShiftDialogProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const [cash, setCash] = useState<number | null>(null);
  const m = useOpenShift();
  useEffect(() => {
    if (open) setCash(null);
  }, [open]);
  const now = Math.floor(Date.now() / 1000);
  const submit = async () => {
    try {
      const s = await m.mutateAsync({ drawerId, openingCash: cash ?? 0 });
      notify(t(`${K}open.done`, { drawer: drawerName }), "success");
      onOpened(s);
    } catch (err) {
      fail(err);
    }
  };
  return (
    <Frame
      open={open}
      onClose={onLater}
      testId="shift-open"
      title={t(`${K}open.title`)}
      sub={t(`${K}open.sub`, { who, drawer: drawerName, when: `${day(now, lang)} ${clock(now, lang)}` })}
      footer={
        <HStack gap="2" w="full">
          <Button variant="outline" flex="1" onClick={onLater} data-testid="shift-open-later">
            {t(`${K}open.later`)}
          </Button>
          <Button colorPalette="brand" flex="1" loading={m.isPending} onClick={() => void submit()} data-testid="shift-open-submit">
            <LockOpenIcon />
            {t(`${K}open.submit`)}
          </Button>
        </HStack>
      }
    >
      <Field.Root gap="1.5">
        <Field.Label fontWeight="semibold">{t(`${K}open.cash`)}</Field.Label>
        <MoneyInput size="lg" value={cash} onValueChange={({ value }) => setCash(value)} autoFocus data-testid="shift-open-cash" />
        <Field.HelperText data-testid="shift-open-last">
          {last
            ? t(`${K}open.last`, { amount: money(last.countedCash, lang), who: last.closedByName || "—", time: clock(last.closedAt, lang) })
            : t(`${K}open.first`)}
        </Field.HelperText>
      </Field.Root>
    </Frame>
  );
}

// ---- Kas masuk / keluar ----

export function CashMoveDialog({ open, shift, onClose }: { open: boolean; shift?: Shift; onClose(): void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const [out, setOut] = useState(true);
  const [amount, setAmount] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<{ amount?: string; note?: string }>({});
  const m = useCashMove();
  useEffect(() => {
    if (!open) return;
    setOut(true);
    setAmount(null);
    setNote("");
    setErrors({});
  }, [open]);
  const submit = async () => {
    if (!shift) return;
    const e: typeof errors = {};
    if (!amount || amount <= 0) e.amount = t("serverErrors.shift.amountInvalid");
    if (!note.trim()) e.note = t("serverErrors.shift.noteRequired");
    setErrors(e);
    if (e.amount || e.note) return;
    try {
      await m.mutateAsync({ shiftId: shift.id, out, amount: amount!, note: note.trim() });
      notify(t(out ? `${K}move.doneOut` : `${K}move.doneIn`, { amount: money(amount!, lang) }), "success");
      onClose();
    } catch (err) {
      const f = serverFieldError(err);
      if (f.field === "amount" || f.field === "note") setErrors({ [f.field]: f.message });
      else notify(f.message, "error");
    }
  };
  return (
    <Frame
      open={open}
      onClose={onClose}
      testId="shift-move"
      title={t(`${K}move.title`)}
      sub={t(`${K}move.sub`)}
      footer={
        <Button colorPalette="brand" w="full" loading={m.isPending} onClick={() => void submit()} data-testid="shift-move-submit">
          {t(`${K}move.submit`)}
        </Button>
      }
    >
      <Stack gap="4">
        <SegmentGroup.Root value={out ? "out" : "in"} onValueChange={(e) => setOut(e.value !== "in")} w="full" data-testid="shift-move-direction">
          <SegmentGroup.Indicator />
          <SegmentGroup.Item value="in" flex="1" justifyContent="center" data-testid="shift-move-in">
            <SegmentGroup.ItemText>
              <HStack gap="1.5">
                <ArrowDownLeftIcon size="14" />
                {t(`${K}move.in`)}
              </HStack>
            </SegmentGroup.ItemText>
            <SegmentGroup.ItemHiddenInput />
          </SegmentGroup.Item>
          <SegmentGroup.Item value="out" flex="1" justifyContent="center" data-testid="shift-move-out">
            <SegmentGroup.ItemText>
              <HStack gap="1.5">
                <ArrowUpRightIcon size="14" />
                {t(`${K}move.out`)}
              </HStack>
            </SegmentGroup.ItemText>
            <SegmentGroup.ItemHiddenInput />
          </SegmentGroup.Item>
        </SegmentGroup.Root>
        <Field.Root gap="1.5" invalid={!!errors.amount}>
          <Field.Label fontWeight="semibold">{t(`${K}move.amount`)}</Field.Label>
          <MoneyInput size="lg" value={amount} onValueChange={({ value }) => setAmount(value)} data-testid="shift-move-amount" />
          <Field.ErrorText>{errors.amount}</Field.ErrorText>
        </Field.Root>
        <Field.Root gap="1.5" invalid={!!errors.note}>
          <Field.Label fontWeight="semibold">{t(`${K}move.note`)}</Field.Label>
          <Input
            value={note}
            maxLength={200}
            onChange={(e) => setNote(e.target.value)}
            placeholder={t(out ? `${K}move.notePlaceholderOut` : `${K}move.notePlaceholderIn`)}
            data-testid="shift-move-note"
          />
          <Field.ErrorText>{errors.note}</Field.ErrorText>
          <Field.HelperText>{t(out ? `${K}move.hintOut` : `${K}move.hintIn`)}</Field.HelperText>
        </Field.Root>
      </Stack>
    </Frame>
  );
}

// ---- Tutup kasir ----

export function CloseShiftDialog({ open, shift, onClose, onClosed }: { open: boolean; shift?: Shift; onClose(): void; onClosed(s: Shift): void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const [draft, setDraft] = useState<CountDraft>(emptyCount);
  const [note, setNote] = useState("");
  const m = useCloseShift();
  useEffect(() => {
    if (!open) return;
    setDraft(emptyCount());
    setNote("");
  }, [open]);
  const total = countTotal(draft);
  const expected = Number(shift?.expectedCash ?? 0n);
  const diff = total - expected;
  const tone = differenceTone(diff);
  const ready = counted(draft);
  const now = Math.floor(Date.now() / 1000);
  const submit = async () => {
    if (!shift) return;
    if (!ready) {
      notify(t(`${K}close.needCount`), "warning");
      return;
    }
    try {
      const s = await m.mutateAsync({ shiftId: shift.id, count: countLines(draft), coins: draft.coins ?? 0, note: note.trim() });
      notify(t(`${K}close.done`, { drawer: s.drawerName }), "success");
      onClosed(s);
    } catch (err) {
      notify(serverFieldError(err).message, "error");
    }
  };
  const setNotes = (den: number, v: string) => {
    const n = v.replace(/\D/g, "");
    setDraft((d) => ({ ...d, notes: { ...d.notes, [den]: n === "" ? null : Math.min(Number(n), 100_000) } }));
  };
  return (
    <Frame
      open={open}
      onClose={onClose}
      testId="shift-close"
      title={t(`${K}close.title`)}
      sub={
        shift
          ? t(`${K}close.sub`, { who: shift.openedByName, from: clock(shift.openedAt, lang), to: clock(now, lang), n: shift.saleCount })
          : ""
      }
      footer={
        <HStack gap="2" w="full">
          <Button variant="outline" flex="1" onClick={onClose}>
            {t(`${K}close.cancel`)}
          </Button>
          <Button colorPalette="brand" flex="1" loading={m.isPending} onClick={() => void submit()} aria-disabled={!ready || undefined} data-testid="shift-close-submit">
            <LockIcon />
            {t(`${K}close.submit`)}
          </Button>
        </HStack>
      }
    >
      <Stack gap="1" data-testid="shift-count">
        {DENOMINATIONS.map((den) => (
          <Grid key={den} templateColumns="1fr 5.5rem 1fr" alignItems="center" gap="3">
            <Text textStyle="sm" fontVariantNumeric="tabular-nums">
              {den.toLocaleString(lang === "en" ? "en-GB" : "id-ID")}
            </Text>
            <Input
              size="xs"
              textAlign="center"
              inputMode="numeric"
              fontWeight="semibold"
              value={draft.notes[den] == null ? "" : String(draft.notes[den])}
              onChange={(e) => setNotes(den, e.target.value)}
              aria-label={t(`${K}close.countOf`, { value: den.toLocaleString(lang === "en" ? "en-GB" : "id-ID") })}
              data-testid={`shift-count-${den}`}
            />
            <Text textStyle="sm" textAlign="end" color="ink.muted" fontVariantNumeric="tabular-nums">
              {money(den * (draft.notes[den] ?? 0), lang)}
            </Text>
          </Grid>
        ))}
        <Grid templateColumns="1fr 5.5rem 1fr" alignItems="center" gap="3">
          <Text textStyle="sm">{t(`${K}close.coins`)}</Text>
          <Box />
          <MoneyInput size="sm" value={draft.coins} onValueChange={({ value }) => setDraft((d) => ({ ...d, coins: value }))} aria-label={t(`${K}close.coins`)} data-testid="shift-count-coins" />
        </Grid>
        <Stack gap="0.5" mt="3" textStyle="sm">
          <Flex justify="space-between">
            <Text color="ink.muted">{t(`${K}close.counted`)}</Text>
            <Text fontWeight="semibold" fontVariantNumeric="tabular-nums" data-testid="shift-counted">
              {money(total, lang)}
            </Text>
          </Flex>
          <Flex justify="space-between">
            <Text color="ink.muted">{t(`${K}close.expected`)}</Text>
            <Text fontWeight="semibold" fontVariantNumeric="tabular-nums" data-testid="shift-expected">
              {money(expected, lang)}
            </Text>
          </Flex>
        </Stack>
        {ready && (
          <Flex
            justify="space-between"
            mt="2"
            px="3"
            py="2"
            rounded="md"
            fontWeight="bold"
            bg={tone === "short" ? "red.subtle" : tone === "over" ? "orange.subtle" : "green.subtle"}
            color={tone === "short" ? "red.fg" : tone === "over" ? "orange.fg" : "green.fg"}
            data-testid="shift-difference"
          >
            <Text>{t(`${K}close.difference`)}</Text>
            <Text fontVariantNumeric="tabular-nums">{signed(diff, lang)}</Text>
          </Flex>
        )}
        <Text textStyle="xs" color="ink.muted">
          {t(`${K}close.hint`)}
        </Text>
        <Field.Root gap="1" mt="2">
          <Field.Label textStyle="xs" color="ink.muted" fontWeight="normal">
            {t(`${K}close.note`)}
          </Field.Label>
          <Input size="sm" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} data-testid="shift-close-note" />
        </Field.Root>
      </Stack>
    </Frame>
  );
}
