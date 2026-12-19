import { Box, Button, Dialog, Flex, IconButton, Portal, SegmentGroup, SimpleGrid, Stack, Text } from "@chakra-ui/react";
import { ArrowLeftIcon, ArrowRightIcon, ListIcon, SparklesIcon, XIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Sale } from "@gen/pos_iface/v1/sale_pb";

import { money } from "../../../../core/routes/pos/words";
import { useLang } from "../../../../core/routes/suppliers/format";
import { backOne, equalParts, evenly, moveOne, planLines, planTotals, type SplitPlan, splitProblem } from "../model";
import { MT } from "../queries";
import { GuestStepper } from "./Dialogs";

type Mode = "menu" | "equal";

// SplitBillDialog is Pisah bill (mockup resto_split_1): "Per menu" moves
// dishes, single portions too, to a new bill (each arrow moves one portion);
// "Bagi rata" splits the total into N equal parts, each paid on its own. Every
// bill stays on the table until the last is paid. Centred on desktop, full
// screen on a phone.
export function SplitBillDialog({
  bill,
  tableName,
  guests,
  nextLabel,
  busy,
  onClose,
  onSplit,
  onEqual,
}: {
  bill: Sale | null;
  tableName: string;
  guests: number;
  nextLabel: string;
  busy: boolean;
  onClose(): void;
  onSplit(lines: { itemId: string; qty: number }[]): void;
  onEqual(parts: number): void;
}) {
  const { t } = useTranslation();
  const lang = useLang();
  const [mode, setMode] = useState<Mode>("menu");
  const [plan, setPlan] = useState<SplitPlan>({});
  const [parts, setParts] = useState(2);
  useEffect(() => {
    setMode("menu");
    setPlan({});
    setParts(Math.max(2, Math.min(guests || 2, 20)));
  }, [bill?.id, guests]);
  const items = bill?.items ?? [];
  const totals = planTotals(items, plan);
  const problem = splitProblem(items, plan);
  const total = Number(bill?.total ?? 0n);
  const amounts = equalParts(total, parts);
  const letters = (n: number) => String.fromCharCode(65 + n);

  return (
    <Dialog.Root open={bill !== null} onOpenChange={({ open }) => !open && onClose()} size={{ base: "full", md: "xl" }} placement="center">
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content h={{ md: "auto" }} maxH={{ md: "85dvh" }} data-testid="split-dialog">
            <Dialog.Header>
              <Stack gap="0.5">
                <Dialog.Title>{t(`${MT}splitTitle`, { name: tableName })}</Dialog.Title>
                <Text textStyle="sm" color="ink.muted">
                  {t(`${MT}splitText`)}
                </Text>
              </Stack>
            </Dialog.Header>
            <Dialog.Body>
              <Stack gap="4">
                <SegmentGroup.Root value={mode} onValueChange={({ value }) => setMode((value as Mode) ?? "menu")} size="sm" data-testid="split-mode">
                  <SegmentGroup.Indicator />
                  <SegmentGroup.Item value="menu" data-testid="split-menu">
                    <SegmentGroup.ItemText>
                      <Flex align="center" gap="1.5">
                        <ListIcon size={14} />
                        {t(`${MT}perMenu`)}
                      </Flex>
                    </SegmentGroup.ItemText>
                    <SegmentGroup.ItemHiddenInput />
                  </SegmentGroup.Item>
                  <SegmentGroup.Item value="equal" data-testid="split-equal">
                    <SegmentGroup.ItemText>
                      <Flex align="center" gap="1.5">
                        <SparklesIcon size={14} />
                        {t(`${MT}equal`)}
                      </Flex>
                    </SegmentGroup.ItemText>
                    <SegmentGroup.ItemHiddenInput />
                  </SegmentGroup.Item>
                </SegmentGroup.Root>

                {mode === "menu" ? (
                  <SimpleGrid columns={{ base: 1, md: 2 }} gap="3">
                    <Box borderWidth="1px" borderColor="border" rounded="lg" p="3" data-testid="split-left">
                      <Flex justify="space-between" mb="2">
                        <Text fontWeight="bold" textStyle="sm">
                          {t(`${MT}billOf`, { label: bill?.billLabel || "A", name: tableName })}
                        </Text>
                        <Text textStyle="xs" color="ink.muted">
                          {t(`${MT}rows`, { n: totals.stayQty })}
                        </Text>
                      </Flex>
                      {items.map((it) => {
                        const left = it.qty - (plan[it.id] ?? 0);
                        if (left <= 0) return null;
                        return (
                          <Flex key={it.id} align="center" gap="2" py="1.5" textStyle="sm">
                            <Text flex="1" minW="0">
                              {it.productName}
                            </Text>
                            <Text color="ink.muted" textStyle="xs" flexShrink={0}>
                              {it.qty > 1 ? t(`${MT}ofQty`, { n: left, of: it.qty }) : "1"}
                            </Text>
                            <Text fontVariantNumeric="tabular-nums" flexShrink={0}>
                              {money(Math.round((Number(it.lineTotal) / it.qty) * left), lang)}
                            </Text>
                            <IconButton size="xs" variant="ghost" color="brand.fg" aria-label={t(`${MT}moveOne`, { name: it.productName })} onClick={() => setPlan((p) => moveOne(p, it))} data-testid={`split-out-${it.productName}`}>
                              <ArrowRightIcon />
                            </IconButton>
                          </Flex>
                        );
                      })}
                      <Flex justify="space-between" mt="2" pt="2" borderTopWidth="1px" borderColor="border" fontWeight="bold" textStyle="sm">
                        <Text>{t(`${MT}subtotalPlain`)}</Text>
                        <Text>{money(totals.stay, lang)}</Text>
                      </Flex>
                    </Box>
                    <Box borderWidth="1.5px" borderColor="brand.solid" bg="brand.subtle/30" rounded="lg" p="3" data-testid="split-right">
                      <Flex justify="space-between" mb="2">
                        <Text fontWeight="bold" textStyle="sm">
                          {t(`${MT}billNew`, { label: nextLabel })}
                        </Text>
                        <Text textStyle="xs" color="ink.muted">
                          {t(`${MT}rows`, { n: totals.moveQty })}
                        </Text>
                      </Flex>
                      {totals.moveQty === 0 && (
                        <Text textStyle="sm" color="ink.muted" py="3">
                          {t(`${MT}splitHint`)}
                        </Text>
                      )}
                      {items.map((it) => {
                        const n = plan[it.id] ?? 0;
                        if (n <= 0) return null;
                        return (
                          <Flex key={it.id} align="center" gap="2" py="1.5" textStyle="sm">
                            <IconButton size="xs" variant="ghost" color="brand.fg" aria-label={t(`${MT}backOne`, { name: it.productName })} onClick={() => setPlan((p) => backOne(p, it.id))} data-testid={`split-back-${it.productName}`}>
                              <ArrowLeftIcon />
                            </IconButton>
                            <Text flex="1" minW="0">
                              {it.productName}
                            </Text>
                            <Text color="ink.muted" textStyle="xs">
                              {n}
                            </Text>
                            <Text fontVariantNumeric="tabular-nums">{money(Math.round((Number(it.lineTotal) / it.qty) * n), lang)}</Text>
                          </Flex>
                        );
                      })}
                      <Flex justify="space-between" mt="2" pt="2" borderTopWidth="1px" borderColor="border" fontWeight="bold" textStyle="sm">
                        <Text>{t(`${MT}subtotalPlain`)}</Text>
                        <Text data-testid="split-new-total">{money(totals.move, lang)}</Text>
                      </Flex>
                    </Box>
                  </SimpleGrid>
                ) : (
                  <Stack gap="3">
                    <Box textAlign="center" borderWidth="1px" borderColor="border" rounded="lg" p="3">
                      <Text textStyle="sm" color="ink.muted">
                        {t(`${MT}total`)}
                      </Text>
                      <Text fontWeight="bold" textStyle="2xl">
                        {money(total, lang)}
                      </Text>
                    </Box>
                    <Text textStyle="sm" fontWeight="semibold">
                      {t(`${MT}splitFor`)}
                    </Text>
                    <GuestStepper value={parts} onChange={(n) => setParts(Math.max(2, Math.min(20, n)))} testId="parts" />
                    <Stack gap="1.5" data-testid="equal-list">
                      {amounts.map((a, i) => (
                        <Flex key={i} justify="space-between" borderWidth="1px" borderColor="border" rounded="md" px="3" py="2" textStyle="sm">
                          <Text fontWeight="semibold">{t(`${MT}bill`, { label: letters(i) })}</Text>
                          <Text fontWeight="semibold" fontVariantNumeric="tabular-nums">
                            {money(a, lang)}
                          </Text>
                        </Flex>
                      ))}
                    </Stack>
                    <Text textStyle="xs" color="ink.muted" data-testid="equal-note">
                      {evenly(amounts) ? t(`${MT}evenly`, { n: parts }) : t(`${MT}unevenly`, { n: parts })}
                    </Text>
                  </Stack>
                )}
              </Stack>
            </Dialog.Body>
            <Dialog.Footer>
              <Text textStyle="xs" color="ink.muted" me="auto" display={{ base: "none", md: "block" }}>
                {t(`${MT}splitFooter`)}
              </Text>
              <Button variant="outline" onClick={onClose}>
                {t("common.cancel")}
              </Button>
              {mode === "menu" ? (
                <Button colorPalette="brand" loading={busy} disabled={problem !== ""} onClick={() => onSplit(planLines(plan))} data-testid="split-submit">
                  {t(`${MT}splitInto`, { n: 2 })}
                </Button>
              ) : (
                <Button colorPalette="brand" loading={busy} onClick={() => onEqual(parts)} data-testid="equal-submit">
                  {t(`${MT}splitInto`, { n: parts })}
                </Button>
              )}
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
