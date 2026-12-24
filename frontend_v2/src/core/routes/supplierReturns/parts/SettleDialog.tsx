import { Badge, Box, Field, Grid, HStack, Input, RadioCard, SegmentGroup, Stack, Text } from "@chakra-ui/react";
import { useQuery } from "@tanstack/react-query";
import { DatePicker, FormDialog, fromIsoDate, MoneyInput, toDateValue, type Ymd } from "@wargasipil/san-ui-kit";
import { CheckCircle2Icon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { type PurchaseReturn, type PurchaseReturnItem, ReturnMoneyForm, ReturnSettleKind } from "@gen/purchasing_iface/v1/return_pb";

import { ChoiceSelect } from "../../../components/ChoiceSelect";
import { errorCode } from "../../../lib/errors";
import { serverFieldError } from "../../../lib/formErrors";
import { notify } from "../../../lib/notify";
import { productClient } from "../../../lib/clients";
import { AccountSelect } from "../../cashBank/parts/AccountSelect";
import { useMoneyAccounts } from "../../cashBank/queries";
import { NoAccountHint } from "./NoAccountHint";
import { momentOfDay, todayYmd } from "../../cashBank/time";
import { PickSearch } from "../../stock/parts/PickSearch";
import { useSupplierBills } from "../../suppliers/queries";
import {
  checkSettle,
  type Choice,
  expiryFromPack,
  hasSettleErrors,
  isOpen,
  lineOutcome,
  PICKING,
  type SettleErrors,
  type SettleLine,
  type SettleState,
  settleRequestOf,
  settleTotals,
  startSettle,
  type UnitLike,
} from "../model";
import { useSettleReturn, useSupplierCredit } from "../queries";
import { isoText, K, money, num, unixDate, useLang } from "../words";

const ymdIso = (d: Ymd) => `${d.year}-${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`;

function useUnits(productId: string) {
  return useQuery({
    queryKey: ["purchasing", "supplierReturns", "units", productId],
    queryFn: async () => {
      const p = (await productClient.getProduct({ id: productId })).product;
      return (p?.units ?? []).filter((u) => u.active) as UnitLike[];
    },
    enabled: !!productId,
    staleTime: 5 * 60_000,
  });
}

// SettleDialog is "Selesaikan" (S3, ret_3.png): per open line Nanti / Ganti
// barang / Uang-kredit. Ganti barang: the same product at its cost by default
// or another product at an agreed value; a new lot (no., expiry) comes into
// the return's warehouse. Uang-kredit: what the supplier agreed; a gap is
// Kerugian retur and closes the line. ONE money form per round: Uang kembali
// into an account, Saldo di pemasok, or Potong tagihan on an unpaid order.
export function SettleDialog({ r, open, onClose }: { r: PurchaseReturn; open: boolean; onClose(): void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const settle = useSettleReturn();
  const today = todayYmd();
  const [s, setS] = useState<SettleState>(() => startSettle(r.items, ymdIso(today)));
  const [tried, setTried] = useState(false);
  useEffect(() => {
    if (open) {
      setS(startSettle(r.items, ymdIso(today)));
      setTried(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, r.id, r.openLineCount]);
  const accountsQ = useMoneyAccounts(false, open);
  const accounts = accountsQ.data ?? [];
  const noAccounts = accountsQ.isSuccess && accounts.length === 0;
  const credit = useSupplierCredit(r.supplierId, open).data;
  const bills = useSupplierBills(r.supplierId, open).data?.rows ?? [];
  const items = r.items;
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const totals = settleTotals(s, items);
  const errors: SettleErrors = tried ? checkSettle(s, items) : { lines: {} };
  const anyMoney = s.lines.some((l) => l.choice === "money");
  const setLine = (id: string, c: Partial<SettleLine>) =>
    setS((cur) => ({
      ...cur,
      lines: cur.lines.map((l) => (l.itemId === id ? { ...l, ...c } : l)),
    }));
  const settled = items.filter((it) => !isOpen(it));

  const parts: string[] = [];
  if (totals.replaced > 0n) parts.push(t(`${K}settle.footReplace`, { what: money(totals.replaced, lang) }));
  if (totals.money > 0n) {
    const key = s.moneyForm === ReturnMoneyForm.CREDIT ? "footCredit" : s.moneyForm === ReturnMoneyForm.BILL ? "footBill" : "footMoney";
    parts.push(t(`${K}settle.${key}`, { amount: money(totals.money, lang) }));
  }
  if (totals.loss > 0n) parts.push(t(`${K}settle.footLoss`, { amount: money(totals.loss, lang) }));
  if (totals.allClosed) parts.push(t(`${K}settle.footDone`));
  const foot = parts.length ? parts.join(" · ") : t(`${K}settle.footNothing`);

  return (
    <FormDialog
      open={open}
      onOpenChange={({ open: o }) => !o && onClose()}
      size="lg"
      title={t(`${K}settle.title`, {
        no: r.returnNo,
        supplier: r.supplierName,
      })}
      saveLabel={t(`${K}settle.save`)}
      cancelLabel={t("common.cancel")}
      summary={{ label: foot }}
      onSubmit={async () => {
        setTried(true);
        const e = checkSettle(s, items);
        if (hasSettleErrors(e)) return false;
        const day = fromIsoDate(s.day) ?? today;
        const out = await settle.mutateAsync(settleRequestOf(r.id, s, items, BigInt(momentOfDay(day))));
        notify(out.openLineCount === 0 ? t(`${K}settle.savedDone`, { no: r.returnNo }) : t(`${K}settle.saved`, { no: r.returnNo }), "success");
      }}
      onError={(err) =>
        notify.failed({
          title: t("v2.saveFailed"),
          description: serverFieldError(err).message,
          code: errorCode(err),
          error: err,
        })
      }
      data-testid="settle-dialog"
    >
      <Stack gap="3">
        {settled.map((it) => (
          <HStack key={it.id} textStyle="xs" color="ink.muted" gap="2">
            <CheckCircle2Icon size={14} />
            <Text>
              {t(`${K}settle.done`, {
                product: it.productName,
                what:
                  it.settleKind === ReturnSettleKind.REPLACE
                    ? t(`${K}settle.doneReplace`, {
                        qty: `${num(it.replacementQty, lang)}`,
                      })
                    : t(`${K}settle.doneMoney`, {
                        amount: money(it.settledAmount, lang),
                      }),
                date: unixDate(r.settlements.find((x) => x.id === it.settlementId)?.settledAt ?? 0n, lang),
              })}
            </Text>
          </HStack>
        ))}
        {s.lines.map((l) => {
          const it = byId.get(l.itemId);
          return it ? <LineCard key={l.itemId} l={l} it={it} r={r} err={errors.lines[l.itemId]} onChange={(c) => setLine(l.itemId, c)} /> : null;
        })}
        {errors.nothing && (
          <Text textStyle="sm" color="fg.error">
            {t(`${K}settle.errNothing`)}
          </Text>
        )}
        {anyMoney && (
          <Box data-testid="settle-money-form">
            <Text textStyle="sm" fontWeight="semibold" mb="2">
              {t(`${K}settle.moneyAs`, { amount: money(totals.money, lang) })}
            </Text>
            <RadioCard.Root
              value={s.moneyForm === ReturnMoneyForm.UNSPECIFIED ? null : String(s.moneyForm)}
              onValueChange={({ value }) =>
                setS((cur) => ({
                  ...cur,
                  moneyForm: Number(value) as ReturnMoneyForm,
                }))
              }
              size="sm"
              colorPalette="brand"
              invalid={errors.moneyForm}
            >
              <Grid templateColumns={{ base: "1fr", md: "repeat(3, 1fr)" }} gap="2">
                <RadioCard.Item value={String(ReturnMoneyForm.REFUND)} data-testid="settle-form-refund">
                  <RadioCard.ItemHiddenInput />
                  <RadioCard.ItemControl>
                    <RadioCard.ItemContent>
                      <RadioCard.ItemText>{t(`${K}settle.refund`)}</RadioCard.ItemText>
                    </RadioCard.ItemContent>
                    <RadioCard.ItemIndicator />
                  </RadioCard.ItemControl>
                  {s.moneyForm === ReturnMoneyForm.REFUND && (
                    <RadioCard.ItemAddon onClick={(e) => e.stopPropagation()}>
                      {noAccounts ? (
                        <NoAccountHint />
                      ) : (
                        <Field.Root invalid={errors.account}>
                          <AccountSelect
                            accounts={accounts}
                            value={s.accountId || null}
                            onChange={(id) => setS((cur) => ({ ...cur, accountId: id }))}
                          />
                          <Field.ErrorText>{t(`${K}settle.errAccount`)}</Field.ErrorText>
                        </Field.Root>
                      )}
                    </RadioCard.ItemAddon>
                  )}
                </RadioCard.Item>
                <RadioCard.Item value={String(ReturnMoneyForm.CREDIT)} data-testid="settle-form-credit">
                  <RadioCard.ItemHiddenInput />
                  <RadioCard.ItemControl>
                    <RadioCard.ItemContent>
                      <RadioCard.ItemText>{t(`${K}settle.credit`)}</RadioCard.ItemText>
                      <RadioCard.ItemDescription>
                        {t(`${K}settle.creditHint`, {
                          amount: money(credit?.balance ?? 0n, lang),
                        })}
                      </RadioCard.ItemDescription>
                    </RadioCard.ItemContent>
                    <RadioCard.ItemIndicator />
                  </RadioCard.ItemControl>
                </RadioCard.Item>
                <RadioCard.Item value={String(ReturnMoneyForm.BILL)} data-testid="settle-form-bill">
                  <RadioCard.ItemHiddenInput />
                  <RadioCard.ItemControl>
                    <RadioCard.ItemContent>
                      <RadioCard.ItemText>{t(`${K}settle.bill`)}</RadioCard.ItemText>
                    </RadioCard.ItemContent>
                    <RadioCard.ItemIndicator />
                  </RadioCard.ItemControl>
                  {s.moneyForm === ReturnMoneyForm.BILL && (
                    <RadioCard.ItemAddon onClick={(e) => e.stopPropagation()}>
                      <Field.Root invalid={errors.po}>
                        {bills.length === 0 ? (
                          <Text textStyle="xs" color="ink.muted">
                            {t(`${K}settle.billNone`)}
                          </Text>
                        ) : (
                          <ChoiceSelect
                            size="sm"
                            value={s.poId}
                            placeholder={t(`${K}settle.billPick`)}
                            items={bills.map((b) => ({
                              value: b.id,
                              label: t(`${K}settle.billItem`, {
                                no: b.poNo,
                                amount: money(b.outstanding, lang),
                              }),
                            }))}
                            onChange={(v) => setS((cur) => ({ ...cur, poId: v }))}
                            ariaLabel={t(`${K}settle.billPick`)}
                            testId="settle-bill"
                          />
                        )}
                        <Field.ErrorText>{t(`${K}settle.errBill`)}</Field.ErrorText>
                      </Field.Root>
                    </RadioCard.ItemAddon>
                  )}
                </RadioCard.Item>
              </Grid>
            </RadioCard.Root>
            {errors.moneyForm && (
              <Text textStyle="xs" color="fg.error" mt="1">
                {t(`${K}settle.errForm`)}
              </Text>
            )}
          </Box>
        )}
        <Grid templateColumns={{ base: "1fr", md: "12rem 1fr" }} gap="3">
          <Field.Root>
            <Field.Label>{t(`${K}settle.date`)}</Field.Label>
            <DatePicker
              value={toDateValue(fromIsoDate(s.day) ?? today)}
              max={toDateValue(today)}
              onValueChange={({ iso }) => iso && setS((cur) => ({ ...cur, day: iso }))}
              label={t(`${K}settle.date`)}
            />
          </Field.Root>
          <Field.Root>
            <Field.Label>{t(`${K}settle.note`)}</Field.Label>
            <Input value={s.note} placeholder={t(`${K}settle.notePh`)} onChange={(e) => setS((cur) => ({ ...cur, note: e.target.value }))} />
          </Field.Root>
        </Grid>
      </Stack>
    </FormDialog>
  );
}

const CHOICES: Choice[] = ["later", "replace", "money"];

function LineCard({
  l,
  it,
  r,
  err,
  onChange,
}: {
  l: SettleLine;
  it: PurchaseReturnItem;
  r: PurchaseReturn;
  err?: SettleErrors["lines"][string];
  onChange(c: Partial<SettleLine>): void;
}) {
  const { t } = useTranslation();
  const lang = useLang();
  const factor = Number(it.unitFactor || 1n);
  const qtyText =
    factor > 1 && it.qty % factor === 0
      ? `${num(it.qty / factor, lang)} ${it.unitName}`
      : `${num(it.qty, lang)}${it.unitName && factor === 1 ? ` ${it.unitName}` : ""}`;
  const replacing = l.productId === PICKING ? "" : l.productId || it.productId;
  const units = useUnits(l.choice === "replace" ? replacing : "").data;
  const same = !l.productId || l.productId === it.productId;
  const picking = l.productId === PICKING;
  const o = lineOutcome(l, it);

  // Ganti barang starts on the same product, the line's own qty and unit.
  const choose = (c: Choice) => {
    if (c === "replace" && !l.qty) {
      onChange({
        choice: c,
        qty: String(factor > 1 && it.qty % factor === 0 ? it.qty / factor : it.qty),
      });
      return;
    }
    if (c === "money" && l.agreed === null) {
      onChange({ choice: c, agreed: Number(it.valueAmount) });
      return;
    }
    onChange({ choice: c });
  };
  useEffect(() => {
    if (!units) return;
    const pick = !l.unitId && same && factor > 1 ? (units.find((u) => u.name === it.unitName)?.id ?? "") : l.unitId;
    onChange({
      productUnits: units,
      unitId: units.some((u) => u.id === pick) ? pick : "",
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [units]);
  const unitName = (l.unitId && l.productUnits.find((u) => u.id === l.unitId)?.name) || l.productUnits.find((u) => u.isBase)?.name || "";
  const cost = same ? it.unitCostPrice * BigInt(Number(l.productUnits.find((u) => u.id === l.unitId)?.factor ?? 1n)) : 0n;
  const otherCost = !same && Number(l.qty) > 0 && l.value ? BigInt(Math.round(l.value / Number(l.qty))) : 0n;

  return (
    <Box borderWidth="1px" borderColor="border" rounded="md" p="3" data-testid={`settle-line-${it.batchNumber || it.id}`}>
      <Grid templateColumns={{ base: "1fr", md: "1fr auto" }} gap="2" alignItems="center">
        <Box minW="0">
          <Text fontWeight="semibold">{it.productName}</Text>
          <Text textStyle="xs" color="ink.muted">
            {t(`${K}settle.lineInfo`, {
              batch: it.batchNumber || "—",
              qty: qtyText,
              value: money(it.valueAmount, lang),
            })}
          </Text>
        </Box>
        <SegmentGroup.Root size="sm" value={l.choice} onValueChange={({ value }) => value && choose(value as Choice)} data-testid="settle-choice">
          <SegmentGroup.Indicator />
          <SegmentGroup.Items
            items={CHOICES.map((c) => ({
              value: c,
              label: t(`${K}settle.${c === "later" ? "later" : c === "replace" ? "replace" : "money"}`),
            }))}
          />
        </SegmentGroup.Root>
      </Grid>
      {l.choice === "money" && (
        <HStack mt="3" gap="3" wrap="wrap" align="end">
          <Field.Root w="48" invalid={!!err?.agreed}>
            <Field.Label>{t(`${K}settle.agreed`)}</Field.Label>
            <MoneyInput value={l.agreed} onValueChange={({ value }) => onChange({ agreed: value })} data-testid="settle-agreed" />
            <Field.ErrorText>
              {err?.agreed === "max"
                ? t(`${K}settle.errAgreedMax`, {
                    max: money(it.valueAmount, lang),
                  })
                : t(`${K}settle.errAgreed`)}
            </Field.ErrorText>
          </Field.Root>
          {o.loss > 0n && (
            <Badge colorPalette="orange" variant="subtle" size="md" data-testid="settle-loss">
              {t(`${K}settle.loss`, { amount: money(o.loss, lang) })}
            </Badge>
          )}
        </HStack>
      )}
      {l.choice === "replace" && (
        <Stack mt="3" gap="3">
          <Grid templateColumns={{ base: "1fr", md: "minmax(0, 1fr) 10rem" }} gap="3">
            <Field.Root invalid={!!err?.product}>
              <Field.Label>
                {t(`${K}settle.product`)}
                <Badge size="xs" colorPalette={same ? "gray" : "brand"} hidden={picking}>
                  {same ? t(`${K}settle.productSame`) : t(`${K}settle.productOther`)}
                </Badge>
              </Field.Label>
              <PickSearch<{ id: string; name: string; sku: string }>
                value={replacing}
                chosen={same ? it.productName : l.productName}
                onPick={(p) =>
                  onChange({
                    productId: !p ? PICKING : p.id !== it.productId ? p.id : "",
                    productName: p?.name ?? "",
                    unitId: "",
                    productUnits: [],
                    value: null,
                  })
                }
                search={async (q) =>
                  (await productClient.listProducts({ query: q, limit: 8 })).products.map((p) => ({
                    id: p.id,
                    name: p.name,
                    sku: p.sku,
                  }))
                }
                itemOf={(p) => ({ id: p.id, label: p.name, hint: p.sku })}
                queryKey="returnReplacement"
                placeholder={t(`${K}settle.searchProduct`)}
                ariaLabel={t(`${K}settle.product`)}
                empty={t(`${K}settle.noProduct`)}
                testId="settle-product"
              />
              <Field.ErrorText>{t(`${K}settle.errProduct`)}</Field.ErrorText>
            </Field.Root>
            {!same && !picking && (
              <Field.Root invalid={!!err?.value}>
                <Field.Label>{t(`${K}settle.agreedValue`)}</Field.Label>
                <MoneyInput value={l.value} onValueChange={({ value }) => onChange({ value })} data-testid="settle-value" />
                <Field.ErrorText>
                  {err?.value === "max"
                    ? t(`${K}settle.errValueMax`, {
                        max: money(it.valueAmount, lang),
                      })
                    : t(`${K}settle.errValue`)}
                </Field.ErrorText>
              </Field.Root>
            )}
          </Grid>
          <Grid templateColumns={{ base: "1fr 1fr", md: "8rem 8rem 1fr 8rem" }} gap="3">
            <Field.Root invalid={!!err?.qty}>
              <Field.Label>{t(`${K}settle.qty`)}</Field.Label>
              <Input
                inputMode="numeric"
                value={l.qty}
                onChange={(e) => onChange({ qty: e.target.value.replace(/\D/g, "") })}
                data-testid="settle-qty"
              />
              <Field.ErrorText>{err?.qty === "max" ? t(`${K}settle.errQtyMax`, { max: qtyText }) : t(`${K}settle.errQty`)}</Field.ErrorText>
            </Field.Root>
            <Field.Root>
              <Field.Label>&nbsp;</Field.Label>
              <ChoiceSelect
                sameWidth={false}
                value={l.unitId}
                items={l.productUnits.map((u) => ({
                  value: u.isBase ? "" : u.id,
                  label: u.name,
                }))}
                onChange={(v) => onChange({ unitId: v })}
                ariaLabel={t(`${K}form.unitLabel`, {
                  name: l.productName || it.productName,
                })}
                testId="settle-unit"
              />
            </Field.Root>
            <Field.Root>
              <Field.Label>{t(`${K}settle.batch`)}</Field.Label>
              <Input value={l.batchNumber} onChange={(e) => onChange({ batchNumber: e.target.value })} data-testid="settle-batch" />
            </Field.Root>
            <Field.Root invalid={!!err?.expiry}>
              <Field.Label>{t(`${K}settle.expiry`)}</Field.Label>
              <ExpiryText value={l.expiry} onChange={(expiry) => onChange({ expiry })} />
              <Field.ErrorText>{t(`${K}settle.errExpiry`)}</Field.ErrorText>
            </Field.Root>
          </Grid>
          <Text textStyle="xs" color="ink.muted">
            {same
              ? t(`${K}settle.into`, {
                  warehouse: r.warehouseName || "—",
                  cost: money(cost, lang),
                  unit: unitName,
                })
              : t(`${K}settle.intoOther`, {
                  warehouse: r.warehouseName || "—",
                  cost: money(otherCost, lang),
                  unit: unitName,
                })}
          </Text>
          {o.loss > 0n && (
            <Badge alignSelf="start" colorPalette="orange" variant="subtle" data-testid="settle-loss">
              {t(`${K}settle.loss`, { amount: money(o.loss, lang) })}
            </Badge>
          )}
        </Stack>
      )}
    </Box>
  );
}

// ExpiryText reads a pack-style expiry ("11/2028") as the month's last day.
function ExpiryText({ value, onChange }: { value: string; onChange(iso: string): void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const [text, setText] = useState(value ? `${value.slice(5, 7)}/${value.slice(0, 4)}` : "");
  return (
    <Box>
      <Input
        value={text}
        placeholder={t(`${K}settle.expiryPh`)}
        onChange={(e) => {
          setText(e.target.value);
          const iso = expiryFromPack(e.target.value);
          onChange(e.target.value.trim() === "" ? "" : iso || "bad");
        }}
        data-testid="settle-expiry"
      />
      {value && value !== "bad" && (
        <Text textStyle="2xs" color="ink.muted">
          {isoText(value, lang)}
        </Text>
      )}
    </Box>
  );
}
