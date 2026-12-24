import { Box, HStack, Input, Switch, Text } from "@chakra-ui/react";
import { useQueryClient } from "@tanstack/react-query";
import { DatePicker, FormDialog, fromIsoDate, MoneyInput, SanSkeleton, toDateValue, type Ymd } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Supplier } from "@gen/inventory_iface/v1/supplier_pb";
import type { PurchaseOrder } from "@gen/purchasing_iface/v1/order_pb";

import { AccountType } from "@gen/finance_iface/v1/finance_pb";

import { errorCode } from "../../../lib/errors";
import { useAuth } from "../../../lib/auth";
import { WAREHOUSE_KEY } from "../../../lib/transport";
import { serverFieldError } from "../../../lib/formErrors";
import { Role } from "@gen/auth_iface/v1/policy_pb";
import { AccountSelect, OUTSIDE_ACCOUNT } from "../../cashBank/parts/AccountSelect";
import { moneyKeys, useMoneyAccounts, useWarehouseAccounts } from "../../cashBank/queries";
import { momentOfDay, todayYmd } from "../../cashBank/time";
import { dayText, dueOf, money, useLang } from "../format";
import { accountIdOf, accountMissing, payAccountRule } from "../model/payAccount";
import { usePayPurchase, useSupplierBills } from "../queries";
import { FormField } from "./FormField";
import { ChoiceSelect } from "../../../components/ChoiceSelect";
import { creditMax, payPlan, startPay } from "../../supplierReturns/model";
import { useSupplierCredit } from "../../supplierReturns/queries";

// byDue puts the bill due first on top (no due day last, then the oldest PO).
export function byDue(a: PurchaseOrder, b: PurchaseOrder): number {
  if (a.dueAt !== b.dueAt) return !a.dueAt ? 1 : !b.dueAt ? -1 : a.dueAt.localeCompare(b.dueAt);
  return Number(a.createdAt - b.createdAt);
}

export interface PayDialogProps {
  open: boolean;
  onOpenChange(details: { open: boolean }): void;
  s: Supplier;
  // poId is the bill the dialog starts on (a bill row's Pay); without it the
  // bill due first.
  poId?: string;
}

// PayDialog is "Pay bill": the supplier's unpaid POs to choose from, the
// amount (no more than is left on it), the money account it leaves (Kas &
// bank; starts on the account the active warehouse's non-cash sales post
// into, usually the bank), the payment date (today = now, an earlier day =
// local noon) and a note. It records the payment with
// PurchasePaymentService.PayPurchase on that one PO (account_id + paid_on);
// Keuangan then books it into the account's statement (the
// supplier_payment_recorded event, a moment later). A payment is on one PO
// (no spreading over several bills). PayPurchase does not check the
// account's balance. The account is required while the shop has one; only
// the owner may pick "Di luar akun" then (money in no account: the bill is
// settled, no account moves; San, 2026-12-15). A shop with no money account
// yet pays without (Keuangan then books nothing).
// The page gives it a new key each time it opens.
export function PayDialog({ open, onOpenChange, s, poId }: PayDialogProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const billsQ = useSupplierBills(s.id, open);
  const pay = usePayPurchase();
  const bills = useMemo(() => [...(billsQ.data?.rows ?? [])].sort(byDue), [billsQ.data]);
  const [billId, setBillId] = useState(poId ?? "");
  // amount is what leaves the account; credit what the supplier's credit
  // pays ("Pakai saldo di pemasok", card RT2: on by default while the
  // supplier holds credit, at most min(credit, what is left on the bill)).
  const [amount, setAmount] = useState<number | null>(null);
  const creditQ = useSupplierCredit(s.id, open);
  const balance = creditQ.data?.balance ?? 0n;
  const [useCredit, setUseCredit] = useState(false);
  const [credit, setCredit] = useState<number | null>(null);
  const [creditErr, setCreditErr] = useState<string>();
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<{ bill?: string; amount?: string; account?: string; date?: string }>({});
  const [started, setStarted] = useState(false);
  const bill = bills.find((b) => b.id === billId);
  const qc = useQueryClient();
  const accountsQ = useMoneyAccounts(false, open);
  const takingsQ = useWarehouseAccounts(open);
  const accounts = accountsQ.data ?? [];
  const owner = useAuth().user?.role === Role.OWNER;
  const rule = payAccountRule(accounts.length, owner);
  const outside = useMemo(
    () => (rule.outside ? { label: t("v2.suppliers.pay.outside"), hint: t("v2.suppliers.pay.outsideHint") } : undefined),
    [rule.outside, t],
  );
  const [accountId, setAccountId] = useState<string | null>(null);
  const today = todayYmd();
  const [day, setDay] = useState<Ymd | null>(today);

  // Start on the account the active warehouse's non-cash sales post into
  // (the bank, usually), else the first bank account, else the first account.
  useEffect(() => {
    if (accountId || !accountsQ.data || !takingsQ.data) return;
    const list = accountsQ.data;
    const active = localStorage.getItem(WAREHOUSE_KEY);
    const takings = takingsQ.data.find((w) => w.warehouseId === active) ?? takingsQ.data[0];
    const start =
      list.find((a) => a.id === takings?.nonCashAccountId) ?? list.find((a) => a.type === AccountType.BANK) ?? list[0];
    if (start) setAccountId(start.id);
  }, [accountId, accountsQ.data, takingsQ.data]);

  // Once the bills are in: start on the asked bill or the one due first, with
  // what is left on it as the amount.
  const startOn = (b: PurchaseOrder) => {
    const plan = startPay(balance, b.outstanding);
    setUseCredit(plan.useCredit);
    setCredit(plan.credit);
    setAmount(plan.fromAccount);
  };
  useEffect(() => {
    if (bills.length === 0 || started || creditQ.isPending) return;
    const start = bills.find((b) => b.id === poId) ?? bills[0]!;
    setStarted(true);
    setBillId(start.id);
    startOn(start);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bills, poId, started, creditQ.isPending]);
  const plan = payPlan(useCredit && balance > 0n, credit, amount);
  const maxCredit = bill ? creditMax(balance, bill.outstanding) : 0;
  const accountName = accounts.find((a) => a.id === accountId)?.name ?? t("v2.suppliers.pay.fromAccount");
  const footer =
    plan.credit > 0 && bill
      ? plan.fromAccount === 0
        ? t("v2.supplierReturns.pay.footerCreditOnly", {
            credit: money(plan.credit, lang),
          })
        : t(plan.total === Number(bill.outstanding) ? "v2.supplierReturns.pay.footer" : "v2.supplierReturns.pay.footerPart", {
            credit: money(plan.credit, lang),
            account: accountName,
            amount: money(plan.fromAccount, lang),
          })
      : undefined;

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("purchasing.payTitle")}
      description={t("v2.suppliers.pay.description", { name: s.name })}
      saveLabel={t("purchasing.actions.pay")}
      cancelLabel={t("common.cancel")}
      summary={footer ? { label: footer } : undefined}
      onSubmit={async () => {
        const e: typeof errors = {};
        const cErr =
          plan.credit > maxCredit
            ? t("v2.supplierReturns.pay.errCreditMax", {
                max: money(maxCredit, lang),
              })
            : undefined;
        setCreditErr(cErr);
        if (!bill) e.bill = t("v2.suppliers.pay.billRequired");
        if (plan.total <= 0) e.amount = t("v2.suppliers.pay.amountRequired");
        else if (bill && plan.total > Number(bill.outstanding))
          e.amount = t("v2.suppliers.pay.amountOver", {
            left: money(bill.outstanding, lang),
          });
        if (plan.fromAccount > 0 && accountMissing(rule, accountId)) e.account = t("v2.suppliers.pay.accountRequired");
        if (!day) e.date = t("v2.suppliers.pay.dateRequired");
        setErrors(e);
        if (cErr || e.bill || e.amount || e.account || !bill || plan.total <= 0 || !day) return false;
        await pay.mutateAsync({
          purchaseOrderId: bill.id,
          amount: BigInt(plan.total),
          creditAmount: BigInt(plan.credit),
          note: note.trim(),
          accountId: accountIdOf(accountId),
          paidOn: BigInt(momentOfDay(day)),
        });
        // The payment is a row in the account's statement too.
        void qc.invalidateQueries({ queryKey: moneyKeys.all });
        notify(
          t("v2.suppliers.pay.done", {
            amount: money(plan.total, lang),
            po: bill.poNo,
            name: s.name,
          }),
          "success",
        );
      }}
      onError={(err) => {
        // purchasing.paid_on_future -> the date, purchasing.overpay -> the
        // amount; anything else (finance.account_archived...) is the toast.
        const fe = serverFieldError(err);
        const field = fe.field === "paidOn" ? "date" : fe.field === "amount" ? "amount" : fe.field === "accountId" ? "account" : undefined;
        if (field) {
          setErrors({ [field]: fe.message });
          return;
        }
        notify.failed({ title: t("v2.saveFailed"), description: fe.message, code: errorCode(err), error: err });
      }}
    >
      {billsQ.isPending ? (
        <SanSkeleton shape="line" lines={3} />
      ) : bills.length === 0 ? (
        <Text color="ink.muted">{t("v2.suppliers.pay.noBills")}</Text>
      ) : (
        <>
          <FormField label={t("v2.suppliers.pay.bill")} required error={errors.bill}>
            <ChoiceSelect
              value={billId}
              onChange={(v) => {
                const next = bills.find((b) => b.id === v);
                setBillId(v);
                if (next) startOn(next);
              }}
              items={bills.map((b) => {
                const due = dueOf(b.dueAt);
                const parts = [b.poNo, t("v2.suppliers.pay.left", { amount: money(b.outstanding, lang) })];
                if (due.day) parts.push(t("v2.suppliers.pay.due", { date: dayText(due.day, lang) }));
                return { value: b.id, label: parts.join(" · ") };
              })}
            />
          </FormField>
          {balance > 0n && bill && (
            <Box borderWidth="1px" borderColor="brand.muted" bg="brand.subtle" rounded="md" p="3" data-testid="pay-credit">
              <HStack justify="space-between" mb={useCredit ? "2" : "0"}>
                <Switch.Root
                  checked={useCredit}
                  onCheckedChange={({ checked }) => {
                    setUseCredit(checked);
                    const c = checked ? maxCredit : 0;
                    setCredit(c);
                    setAmount(Math.max(0, Number(bill.outstanding) - c));
                  }}
                  colorPalette="brand"
                  data-testid="pay-credit-switch"
                >
                  <Switch.HiddenInput />
                  <Switch.Control />
                  <Switch.Label fontWeight="semibold">{t("v2.supplierReturns.pay.useCredit")}</Switch.Label>
                </Switch.Root>
                <Text textStyle="xs" color="ink.muted">
                  {t("v2.supplierReturns.pay.creditOf", {
                    amount: money(balance, lang),
                  })}
                </Text>
              </HStack>
              {useCredit && (
                <FormField label="" hint={creditErr ? undefined : t("v2.supplierReturns.pay.creditHint")} error={creditErr}>
                  <MoneyInput
                    value={credit}
                    aria-label={t("v2.supplierReturns.pay.useCredit")}
                    onValueChange={({ value }) => {
                      setCredit(value);
                      setAmount(Math.max(0, Number(bill.outstanding) - Math.min(value ?? 0, maxCredit)));
                    }}
                    data-testid="pay-credit-amount"
                  />
                </FormField>
              )}
            </Box>
          )}
          <FormField
            label={balance > 0n && useCredit ? t("v2.supplierReturns.pay.fromAccount") : t("purchasing.amount")}
            required={!(balance > 0n && useCredit)}
            hint={
              bill
                ? t("v2.suppliers.pay.amountHint", {
                    left: money(bill.outstanding, lang),
                  })
                : undefined
            }
            error={errors.amount}
          >
            <MoneyInput
              size="lg"
              value={amount}
              onValueChange={({ value }) => setAmount(value)}
              css={{ fontSize: "xl", fontWeight: "semibold" }}
            />
          </FormField>
          <FormField
            label={t("v2.suppliers.pay.fromAccount")}
            required
            hint={
              accounts.length === 0 && !accountsQ.isPending
                ? t("v2.suppliers.pay.noAccounts")
                : accountId === OUTSIDE_ACCOUNT
                  ? t("v2.suppliers.pay.outsideChosen")
                  : t("v2.suppliers.pay.fromAccountHint")
            }
            error={errors.account}
          >
            <AccountSelect accounts={accounts} value={accountId} onChange={setAccountId} outside={outside} />
          </FormField>
          <FormField label={t("v2.suppliers.pay.paidAt")} required error={errors.date}>
            <DatePicker
              value={day ? toDateValue(day) : null}
              onValueChange={({ iso }) => setDay(iso ? fromIsoDate(iso) : null)}
              max={toDateValue(today)}
              label={t("v2.suppliers.pay.paidAt")}
            />
          </FormField>
          <FormField label={t("purchasing.note")}>
            <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder={t("v2.suppliers.pay.notePlaceholder")} />
          </FormField>
        </>
      )}
    </FormDialog>
  );
}
