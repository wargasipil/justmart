import { Button, Grid, Input } from "@chakra-ui/react";
import { DatePicker, FormDialog, fromIsoDate, MoneyInput, toDateValue, type Ymd } from "@wargasipil/san-ui-kit";
import { notify } from "../../lib/notify";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { PaymentSource, type Sale } from "@gen/pos_iface/v1/sale_pb";

import { useAuth } from "../../lib/auth";
import { hasRole, MANAGERS } from "../../lib/roles";

import { errorCode } from "../../lib/errors";
import { serverFieldError } from "../../lib/formErrors";
import { WAREHOUSE_KEY } from "../../lib/transport";
import { FormField } from "../cashBank/parts/FormField";
import { AccountSelect } from "../cashBank/parts/AccountSelect";
import { useMoneyAccounts, useWarehouseAccounts } from "../cashBank/queries";
import { momentOfDay, todayYmd } from "../cashBank/time";
import { money, unixDay, useLang } from "../suppliers/format";
import { checkReceivePayment, type FieldError, receiveDefaults, type ReceiveErrors, type ReceiveForm } from "./model";
import { useReceiveSalePayment } from "./queries";

const E = "v2.credit.";

export interface ReceivePaymentDialogProps {
  open: boolean;
  onOpenChange(details: { open: boolean }): void;
  // sale is the credit sale being paid (null while none is picked).
  sale: Sale | null;
}

// ReceivePaymentDialog ("Terima pembayaran") takes money on a credit sale:
// the amount (the whole rest to start, part payments allowed), the account it
// goes into (starting on the warehouse's cash takings account: a customer
// usually pays at the counter), the day and a note. Keuangan books it from
// the sale_payment_received event. Reused by F5's order page.
export function ReceivePaymentDialog({ open, onOpenChange, sale }: ReceivePaymentDialogProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const receive = useReceiveSalePayment();
  // Money accounts are the managers' (FinanceService); at the till the
  // payment goes to the warehouse's takings account for cash or non-cash.
  const { user } = useAuth();
  const manager = hasRole(user?.role, MANAGERS);
  const [source, setSource] = useState<PaymentSource>(PaymentSource.CASH);
  const accountsQ = useMoneyAccounts(false, open && manager);
  const takingsQ = useWarehouseAccounts(open && manager);
  const accounts = accountsQ.data ?? [];
  // A manager picks a money account; with none set up yet (or at the till) the
  // payment names cash / non-cash and lands on the warehouse's takings account,
  // or only on the sale when that is not set either. Sending neither an account
  // nor a source is refused (sale.payment_destination_required).
  const pickAccount = manager && accounts.length > 0;
  const today = todayYmd();
  const outstanding = Number(sale?.outstanding ?? 0n);
  const [form, setForm] = useState<ReceiveForm>(() => receiveDefaults(outstanding, today));
  const [errors, setErrors] = useState<ReceiveErrors>({});
  const [serverError, setServerError] = useState<Partial<Record<"amount" | "day", string>>>({});

  // A fresh form on every open, on what the picked sale still owes.
  useEffect(() => {
    if (!open) return;
    setForm(receiveDefaults(Number(sale?.outstanding ?? 0n), todayYmd()));
    setErrors({});
    setServerError({});
  }, [open, sale?.id, sale?.outstanding]);

  // Start on the active warehouse's cash takings account.
  useEffect(() => {
    if (!open || form.account || !accountsQ.data || !takingsQ.data) return;
    const active = localStorage.getItem(WAREHOUSE_KEY);
    const takings = takingsQ.data.find((w) => w.warehouseId === active) ?? takingsQ.data[0];
    const start = accountsQ.data.find((a) => a.id === takings?.cashAccountId) ?? accountsQ.data[0];
    if (start) setForm((f) => ({ ...f, account: start.id }));
  }, [open, form.account, accountsQ.data, takingsQ.data]);

  const say = (e?: FieldError) => (e ? t(`${E}err.${e.key}`, { ...e.vars, owed: money(outstanding, lang) }) : undefined);
  const set = (patch: Partial<ReceiveForm>) => setForm((f) => ({ ...f, ...patch }));

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t(`${E}receive.title`)}
      description={sale ? t(`${E}receive.description`, { sale: sale.saleNo, owed: money(outstanding, lang) }) : undefined}
      saveLabel={t(`${E}receive.button`)}
      cancelLabel={t("common.cancel")}
      onSubmit={async () => {
        if (!sale) return false;
        const e = checkReceivePayment(form, {
          outstanding,
          saleDay: unixDay(sale.completedAt),
          today,
          needAccount: accounts.length > 0,
        });
        setErrors(e);
        setServerError({});
        if (Object.keys(e).length > 0 || !form.amount || !form.day) return false;
        await receive.mutateAsync({
          saleId: sale.id,
          amount: BigInt(form.amount),
          accountId: pickAccount ? (form.account ?? "") : "",
          paymentSource: pickAccount ? PaymentSource.UNSPECIFIED : source,
          paidOn: BigInt(momentOfDay(form.day as Ymd)),
          note: form.note.trim(),
        });
        notify(t(`${E}receive.done`, { amount: money(form.amount, lang), sale: sale.saleNo }), "success");
      }}
      onError={(err) => {
        const fe = serverFieldError(err);
        const field = fe.field === "amount" ? "amount" : fe.field === "paidOn" ? "day" : undefined;
        if (field) {
          setServerError({ [field]: fe.message });
          return;
        }
        notify.failed({ title: t("v2.saveFailed"), description: fe.message, code: errorCode(err), error: err });
      }}
    >
      <FormField
        label={t(`${E}receive.amount`)}
        required
        hint={t(`${E}receive.amountHint`, { owed: money(outstanding, lang) })}
        error={say(errors.amount) ?? serverError.amount}
      >
        <MoneyInput
          size="lg"
          value={form.amount}
          onValueChange={({ value }) => set({ amount: value })}
          css={{ fontSize: "xl", fontWeight: "semibold" }}
        />
      </FormField>
      <FormField
        label={t(`${E}receive.account`)}
        required={manager && accounts.length > 0}
        hint={!manager ? undefined : accounts.length === 0 && !accountsQ.isPending ? t(`${E}receive.noAccounts`) : t(`${E}receive.accountHint`)}
        error={say(errors.account)}
      >
        {!pickAccount ? (
          <Grid templateColumns="1fr 1fr" gap="2" role="group" aria-label={t(`${E}receive.account`)}>
            {[PaymentSource.CASH, PaymentSource.NON_CASH].map((v) => (
              <Button
                key={v}
                variant={source === v ? "subtle" : "outline"}
                colorPalette={source === v ? "brand" : "gray"}
                aria-pressed={source === v}
                onClick={() => setSource(v)}
              >
                {t(v === PaymentSource.CASH ? "v2.orders.pay.cash" : "v2.orders.pay.nonCash")}
              </Button>
            ))}
          </Grid>
        ) : (
          <AccountSelect accounts={accounts} value={form.account} onChange={(account) => set({ account })} />
        )}
      </FormField>
      <FormField label={t(`${E}receive.day`)} required error={say(errors.day) ?? serverError.day}>
        <DatePicker
          value={form.day ? toDateValue(form.day) : null}
          onValueChange={({ iso }) => set({ day: iso ? fromIsoDate(iso) : null })}
          max={toDateValue(today)}
          label={t(`${E}receive.day`)}
        />
      </FormField>
      <FormField label={t(`${E}receive.note`)}>
        <Input value={form.note} onChange={(e) => set({ note: e.target.value })} placeholder={t(`${E}receive.notePlaceholder`)} />
      </FormField>
    </FormDialog>
  );
}
