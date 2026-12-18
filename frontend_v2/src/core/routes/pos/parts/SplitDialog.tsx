import { Box, Button, CloseButton, Dialog, Field, Flex, Grid, HStack, IconButton, Portal, Stack, Text, useBreakpointValue } from "@chakra-ui/react";
import { MoneyInput } from "@wargasipil/san-ui-kit";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { useLang } from "../../suppliers/format";
import { fillLast, splitChange, splitLeft, splitProblem, splitStart, type TenderDraft, type TenderKind, tenderKinds } from "../model/tenders";
import { K, money } from "../words";

const S = `${K}split.`;

export interface SplitDialogProps {
  open: boolean;
  total: number;
  paying: boolean;
  onClose(): void;
  onPay(tenders: TenderDraft[]): void;
}

// SplitDialog is Bagi bayar (card R3, restaurant): one bill paid in parts,
// each Tunai, QRIS or Kartu. It opens with the bill shared half cash, half
// QRIS; the last part follows whatever the others leave. The cash part may
// take more than its share (Uang diterima) and gives the change. Pay is the
// solid button, enabled once the parts add up to the total exactly.
export function SplitDialog({ open, total, paying, onClose, onPay }: SplitDialogProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const [parts, setParts] = useState<TenderDraft[]>(() => splitStart(total));
  // A phone gets the whole screen; a wider screen a centred window.
  const phone = useBreakpointValue({ base: true, md: false }, { ssr: false }) ?? false;
  // Re-seed on every open: the bill may have changed since.
  useEffect(() => {
    if (open) setParts(splitStart(total));
  }, [open, total]);

  const set = (i: number, patch: Partial<TenderDraft>, follow = true) => {
    const next = parts.map((p, j) => (j === i ? { ...p, ...patch } : p));
    // Typing an amount above the last part re-fills the last one.
    setParts(follow && "amount" in patch && i < parts.length - 1 ? fillLast(total, next) : next);
  };
  const add = () => {
    const used = new Set(parts.map((p) => p.kind));
    const kind: TenderKind = tenderKinds.find((k) => !used.has(k)) ?? "card";
    setParts(fillLast(total, [...parts, { kind, amount: null, received: null }]));
  };
  const remove = (i: number) => setParts(fillLast(total, parts.filter((_, j) => j !== i)));

  const problem = splitProblem(total, parts);
  const left = splitLeft(total, parts);
  const change = splitChange(parts);
  const cashTaken = (i: number) => parts.some((p, j) => j !== i && p.kind === "cash");

  return (
    <Dialog.Root open={open} onOpenChange={({ open: o }) => !o && onClose()} placement="center" size={phone ? "full" : "md"}>
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content data-testid="pos-split">
            <Dialog.Header>
              <Stack gap="0">
                <Dialog.Title>{t(`${S}title`)}</Dialog.Title>
                <Text textStyle="sm" color="ink.muted">
                  {t(`${S}total`, { total: money(total, lang) })}
                </Text>
              </Stack>
            </Dialog.Header>
            <Dialog.CloseTrigger asChild>
              <CloseButton size="sm" />
            </Dialog.CloseTrigger>
            <Dialog.Body>
              <Stack gap="3">
                {parts.map((p, i) => (
                  <Box key={i} borderWidth="1px" borderColor="border" rounded="lg" p="3" data-testid={`split-part-${i}`}>
                    <Flex align="center" gap="2" mb="2">
                      <Text textStyle="sm" fontWeight="semibold" flex="1">
                        {t(`${S}part`, { n: i + 1 })}
                      </Text>
                      {parts.length > 1 && (
                        <IconButton size="xs" variant="ghost" aria-label={t(`${S}remove`, { n: i + 1 })} onClick={() => remove(i)}>
                          <Trash2Icon />
                        </IconButton>
                      )}
                    </Flex>
                    <Grid templateColumns="repeat(3, 1fr)" gap="2" role="group" aria-label={t(`${S}method`, { n: i + 1 })}>
                      {tenderKinds.map((k) => {
                        const on = p.kind === k;
                        return (
                          <Button
                            key={k}
                            size="sm"
                            variant={on ? "subtle" : "outline"}
                            colorPalette={on ? "brand" : "gray"}
                            borderColor={on ? "brand.solid" : undefined}
                            aria-pressed={on}
                            disabled={k === "cash" && !on && cashTaken(i)}
                            onClick={() => set(i, { kind: k, received: k === "cash" ? p.received : null }, false)}
                            data-testid={`split-${i}-${k}`}
                          >
                            {t(`${S}kind.${k}`)}
                          </Button>
                        );
                      })}
                    </Grid>
                    <Grid templateColumns={p.kind === "cash" ? "1fr 1fr" : "1fr"} gap="2" mt="2">
                      <Field.Root gap="1">
                        <Field.Label color="ink.muted" fontWeight="normal" textStyle="xs">
                          {t(`${S}amount`)}
                        </Field.Label>
                        <MoneyInput value={p.amount} onValueChange={({ value }) => set(i, { amount: value })} data-testid={`split-${i}-amount`} />
                      </Field.Root>
                      {p.kind === "cash" && (
                        <Field.Root gap="1">
                          <Field.Label color="ink.muted" fontWeight="normal" textStyle="xs">
                            {t(`${S}received`)}
                          </Field.Label>
                          <MoneyInput value={p.received} onValueChange={({ value }) => set(i, { received: value }, false)} data-testid={`split-${i}-received`} />
                        </Field.Root>
                      )}
                    </Grid>
                  </Box>
                ))}
                {parts.length < 3 && (
                  <Button variant="outline" size="sm" onClick={add} data-testid="split-add">
                    <PlusIcon />
                    {t(`${S}add`)}
                  </Button>
                )}
                <Stack gap="1" textStyle="sm">
                  {left !== 0 && (
                    <Flex justify="space-between" color="orange.fg" data-testid="split-left">
                      <Text>{left > 0 ? t(`${S}left`) : t(`${S}over`)}</Text>
                      <Text fontVariantNumeric="tabular-nums">{money(Math.abs(left), lang)}</Text>
                    </Flex>
                  )}
                  {change > 0 && (
                    <Flex justify="space-between" fontWeight="semibold">
                      <Text>{t(`${S}change`)}</Text>
                      <Text color="green.fg" fontVariantNumeric="tabular-nums" data-testid="split-change">
                        {money(change, lang)}
                      </Text>
                    </Flex>
                  )}
                </Stack>
              </Stack>
            </Dialog.Body>
            <Dialog.Footer flexDirection="column" alignItems="stretch" gap="1">
              <HStack gap="2">
                <Button variant="outline" onClick={onClose} flex="1">
                  {t(`${S}cancel`)}
                </Button>
                <Button
                  colorPalette="brand"
                  flex="2"
                  aria-disabled={problem !== null || undefined}
                  opacity={problem ? 0.6 : 1}
                  loading={paying}
                  onClick={() => problem === null && onPay(parts)}
                  data-testid="split-pay"
                >
                  {t(`${S}pay`, { total: money(total, lang) })}
                </Button>
              </HStack>
              {problem && problem !== "empty" && (
                <Text textStyle="xs" color="ink.muted" textAlign="center" data-testid="split-problem">
                  {t(`${S}problem.${problem}`)}
                </Text>
              )}
            </Dialog.Footer>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}
