import { Button, chakra, HStack, Stack, Table, Text } from "@chakra-ui/react";
import {
  DatePicker,
  DetailPage,
  FormDialog,
  fromIsoDate,
  MoneyInput,
  SanSkeleton,
  StatusBadge,
  SummaryTiles,
  toDateValue,
  type Ymd,
} from "@wargasipil/san-ui-kit";
import { BanknoteIcon, PlusIcon } from "lucide-react";
import type { TFunction } from "i18next";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import type { Supplier } from "@gen/inventory_iface/v1/supplier_pb";
import { SupplierCreditKind, type SupplierCreditEntry } from "@gen/purchasing_iface/v1/return_pb";

import { errorCode } from "../../../lib/errors";
import { serverFieldError } from "../../../lib/formErrors";
import { notify } from "../../../lib/notify";
import { AccountSelect } from "../../cashBank/parts/AccountSelect";
import { useMoneyAccounts } from "../../cashBank/queries";
import { NoAccountHint } from "./NoAccountHint";
import { momentOfDay, todayYmd } from "../../cashBank/time";
import { Pager } from "../../suppliers/parts/Pager";
import { ENTRIES_PAGE, useCashOut, useCreditEntries, useSupplierCredit, useSupplierReturns } from "../queries";
import { dayMonth, K, money, statusText, useLang } from "../words";

// CreditPanel is the supplier page's rail tab "Retur & saldo" (S5, ret_5):
// tiles Saldo di pemasok / Retur belum selesai / Kerugian retur (tahun ini),
// this supplier's returns, the credit history (in from returns, out in
// payments and cash-outs, the running balance), Retur baru and Cairkan saldo
// (the supplier pays the credit out into an account, S5 = a).
export function CreditPanel({ s }: { s: Supplier }) {
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const creditQ = useSupplierCredit(s.id);
  const c = creditQ.data;
  const [retPage, setRetPage] = useState(0);
  const [entPage, setEntPage] = useState(0);
  const returnsQ = useSupplierReturns(s.id, retPage);
  const entriesQ = useCreditEntries(s.id, entPage);
  const [cashing, setCashing] = useState(false);
  const accounts = new Map((useMoneyAccounts(false).data ?? []).map((a) => [a.id, a.name]));
  const balance = c?.balance ?? 0n;
  const lossCount = (returnsQ.data?.rows ?? []).filter((r) => r.lossAmount > 0n).length;
  const actions = (
    <HStack gap="2">
      {balance > 0n && (
        <Button size="sm" variant="outline" onClick={() => setCashing(true)} data-testid="credit-cashout">
          <BanknoteIcon />
          {t(`${K}credit.cashOut`)}
        </Button>
      )}
      <Button size="sm" variant="outline" onClick={() => navigate(`/inventory/batches?pick=return`)} data-testid="credit-new-return">
        <PlusIcon />
        {t(`${K}new`)}
      </Button>
    </HStack>
  );
  return (
    <DetailPage.Panel value="returns" title={t(`${K}credit.title`)} actions={actions}>
      <SummaryTiles.Root mb="4" gridTemplateColumns={{ base: "1fr 1fr", lg: "repeat(3, 1fr)" }} data-testid="credit-tiles">
        <SummaryTiles.Tile
          loading={creditQ.isPending}
          label={t(`${K}credit.balance`)}
          value={money(balance, lang)}
          context={t(`${K}credit.balanceHint`)}
        />
        <SummaryTiles.Tile
          loading={creditQ.isPending}
          label={t(`${K}credit.open`)}
          value={t(`${K}credit.openValue`, {
            count: c?.openReturns ?? 0,
            amount: money(c?.openReturnsAmount ?? 0n, lang),
          })}
          tone={(c?.openReturns ?? 0) > 0 ? "warning" : undefined}
        />
        <SummaryTiles.Tile
          loading={creditQ.isPending}
          label={t(`${K}credit.loss`)}
          value={money(c?.lossThisYear ?? 0n, lang)}
          context={lossCount > 0 ? t(`${K}credit.lossHint`, { count: lossCount }) : undefined}
        />
      </SummaryTiles.Root>

      <Text textStyle="xs" fontWeight="semibold" color="ink.muted" textTransform="uppercase" mb="1">
        {t(`${K}credit.returns`)}
      </Text>
      {returnsQ.isPending ? (
        <SanSkeleton shape="line" lines={3} />
      ) : (returnsQ.data?.rows ?? []).length === 0 ? (
        <Text textStyle="sm" color="ink.muted" mb="4">
          {t(`${K}credit.noReturns`)}
        </Text>
      ) : (
        <>
          <Table.Root size="sm" interactive data-testid="credit-returns">
            <Table.Header>
              <Table.Row>
                <Table.ColumnHeader>{t(`${K}col.no`)}</Table.ColumnHeader>
                <Table.ColumnHeader>{t(`${K}col.date`)}</Table.ColumnHeader>
                <Table.ColumnHeader textAlign="end" hideBelow="md">
                  {t(`${K}col.value`)}
                </Table.ColumnHeader>
                <Table.ColumnHeader textAlign="end">{t(`${K}col.open`)}</Table.ColumnHeader>
                <Table.ColumnHeader>{t(`${K}col.status`)}</Table.ColumnHeader>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {returnsQ.data!.rows.map((r) => {
                const st = statusText(t, r);
                return (
                  <Table.Row key={r.id} cursor="pointer" onClick={() => navigate(`/supplier-returns/${r.id}`)}>
                    <Table.Cell color="brand.fg" fontFamily="mono" fontWeight="semibold">
                      {r.returnNo}
                    </Table.Cell>
                    <Table.Cell>{dayMonth(r.createdAt, lang)}</Table.Cell>
                    <Table.Cell textAlign="end" hideBelow="md">
                      {money(r.refundAmount, lang)}
                    </Table.Cell>
                    <Table.Cell textAlign="end">{r.openAmount > 0n ? money(r.openAmount, lang) : "–"}</Table.Cell>
                    <Table.Cell>
                      <StatusBadge status={st.tone} size="sm" label={st.label} />
                    </Table.Cell>
                  </Table.Row>
                );
              })}
            </Table.Body>
          </Table.Root>
          <Pager page={retPage} pageSize={ENTRIES_PAGE} total={returnsQ.data!.total} onPageChange={setRetPage} />
        </>
      )}

      <Text textStyle="xs" fontWeight="semibold" color="ink.muted" textTransform="uppercase" mt="5" mb="1">
        {t(`${K}credit.history`)}
      </Text>
      {entriesQ.isPending ? (
        <SanSkeleton shape="line" lines={3} />
      ) : (entriesQ.data?.rows ?? []).length === 0 ? (
        <Text textStyle="sm" color="ink.muted">
          {t(`${K}credit.noHistory`)}
        </Text>
      ) : (
        <>
          <Table.Root size="sm" data-testid="credit-history">
            <Table.Header>
              <Table.Row>
                <Table.ColumnHeader>{t(`${K}credit.colDate`)}</Table.ColumnHeader>
                <Table.ColumnHeader>{t(`${K}credit.colWhat`)}</Table.ColumnHeader>
                <Table.ColumnHeader textAlign="end">{t(`${K}credit.colAmount`)}</Table.ColumnHeader>
                <Table.ColumnHeader textAlign="end" hideBelow="md">
                  {t(`${K}credit.colBalance`)}
                </Table.ColumnHeader>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {entriesQ.data!.rows.map((e) => (
                <Table.Row key={e.id} data-testid="credit-entry">
                  <Table.Cell>{dayMonth(e.occurredAt, lang)}</Table.Cell>
                  <Table.Cell>{entryText(t, e, accounts.get(e.accountId) ?? "")}</Table.Cell>
                  <Table.Cell textAlign="end" color={e.amount >= 0n ? "green.fg" : "red.fg"} fontWeight="semibold">
                    {e.amount >= 0n ? "+ " : "− "}
                    {money(e.amount >= 0n ? e.amount : -e.amount, lang)}
                  </Table.Cell>
                  <Table.Cell textAlign="end" hideBelow="md">
                    {money(e.balanceAfter, lang)}
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table.Root>
          <Pager page={entPage} pageSize={ENTRIES_PAGE} total={entriesQ.data!.total} onPageChange={setEntPage} />
        </>
      )}
      <CashOutDialog s={s} balance={balance} open={cashing} onClose={() => setCashing(false)} />
    </DetailPage.Panel>
  );
}

function entryText(t: TFunction, e: SupplierCreditEntry, account: string): string {
  switch (e.kind) {
    case SupplierCreditKind.RETURN:
      return t(`${K}credit.kind1`, { no: e.returnNo || "—" });
    case SupplierCreditKind.PAYMENT:
      return t(`${K}credit.kind2`, { no: e.poNo || "—" });
    default:
      return t(`${K}credit.kind3`, { account: account || "—" });
  }
}

function CashOutDialog({ s, balance, open, onClose }: { s: Supplier; balance: bigint; open: boolean; onClose(): void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const cashOut = useCashOut();
  const accountsQ = useMoneyAccounts(false, open);
  const accounts = accountsQ.data ?? [];
  const noAccounts = accountsQ.isSuccess && accounts.length === 0;
  const today = todayYmd();
  const [amount, setAmount] = useState<number | null>(Number(balance));
  const [accountId, setAccountId] = useState<string | null>(null);
  const [day, setDay] = useState<Ymd>(today);
  const [errors, setErrors] = useState<{ amount?: string; account?: string }>({});
  return (
    <FormDialog
      open={open}
      onOpenChange={({ open: o }) => {
        if (!o) onClose();
        else setAmount(Number(balance));
      }}
      title={t(`${K}credit.cashOutTitle`, { name: s.name })}
      description={t(`${K}credit.cashOutText`)}
      saveLabel={t(`${K}credit.cashOut`)}
      cancelLabel={t("common.cancel")}
      onSubmit={async () => {
        const e: typeof errors = {};
        if (!amount || amount <= 0) e.amount = t(`${K}credit.errAmount`);
        else if (amount > Number(balance)) e.amount = t(`${K}credit.errMax`, { max: money(balance, lang) });
        if (!accountId) e.account = t(`${K}credit.errAccount`);
        setErrors(e);
        if (e.amount || e.account || !amount || !accountId) return false;
        await cashOut.mutateAsync({
          supplierId: s.id,
          accountId,
          amount: BigInt(amount),
          receivedOn: BigInt(momentOfDay(day)),
        });
        notify(
          t(`${K}credit.cashOutDone`, {
            amount: money(amount, lang),
            name: s.name,
          }),
          "success",
        );
      }}
      onError={(err) =>
        notify.failed({
          title: t("v2.saveFailed"),
          description: serverFieldError(err).message,
          code: errorCode(err),
          error: err,
        })
      }
      data-testid="cashout-dialog"
    >
      <Stack gap="3">
        <Stack gap="1">
          <Text textStyle="sm" fontWeight="medium">
            {t(`${K}credit.cashOutAmount`)}
          </Text>
          <MoneyInput value={amount} onValueChange={({ value }) => setAmount(value)} />
          <chakra.span textStyle="xs" color={errors.amount ? "fg.error" : "ink.muted"}>
            {errors.amount ?? t(`${K}credit.cashOutMax`, { amount: money(balance, lang) })}
          </chakra.span>
        </Stack>
        <Stack gap="1">
          <Text textStyle="sm" fontWeight="medium">
            {t(`${K}credit.cashOutAccount`)}
          </Text>
          {noAccounts ? <NoAccountHint /> : <AccountSelect accounts={accounts} value={accountId} onChange={setAccountId} />}
          {errors.account && !noAccounts && (
            <chakra.span textStyle="xs" color="fg.error">
              {errors.account}
            </chakra.span>
          )}
        </Stack>
        <Stack gap="1">
          <Text textStyle="sm" fontWeight="medium">
            {t(`${K}credit.cashOutDate`)}
          </Text>
          <DatePicker
            value={toDateValue(day)}
            max={toDateValue(today)}
            onValueChange={({ iso }) => iso && setDay(fromIsoDate(iso) ?? today)}
            label={t(`${K}credit.cashOutDate`)}
          />
        </Stack>
      </Stack>
    </FormDialog>
  );
}
