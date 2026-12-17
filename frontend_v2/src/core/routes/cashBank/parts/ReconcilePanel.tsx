import { Box, Field, Flex, Heading, Text } from "@chakra-ui/react";
import { BusyButton, DatePicker, DetailPage, fromIsoDate, MoneyInput, toDateValue, type Ymd } from "@wargasipil/san-ui-kit";
import { CheckIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { useCanWrite } from "../access";
import { K, plain, useLang } from "../format";
import { typeOf } from "../ledger";
import type { MoneyAccount } from "../model";
import { useBalanceAt, useLedger } from "../queries";
import { checkRequest, difference, likelyCauses, remaining } from "../reconcile";
import { sameDay, statementMoment, todayYmd, unixAt } from "../time";
import { useSaveCheck } from "../useSaveCheck";
import { CauseList, causeText } from "./CauseList";
import { CheckCard } from "./CheckCard";
import { CheckRow } from "./CheckRow";
import { DifferenceValue } from "./DifferenceValue";
import { ReasonField } from "./ReasonField";
import { ReconHistory } from "./ReconHistory";

// The words of the check differ for a bank (its statement) and a wallet (its history).
const keysOf = (bank: boolean) =>
  bank
    ? { date: `${K}rec.dateBank`, balance: `${K}rec.balanceBank`, hint: `${K}rec.hintBank` }
    : { date: `${K}rec.dateWallet`, balance: `${K}rec.balanceWallet`, hint: `${K}rec.hintWallet` };

// ReconcilePanel is the Cocokkan saldo tab of a bank account or wallet: the
// statement's day and the balance it shows (typed), the app's balance at
// that moment (the end of the day, or now for today), the difference (red,
// or a green "Cocok"), and the likely causes to tick (the movements of that
// day and the day before). A difference needs a reason (ticked causes are
// added to it). "Catat selisih sebagai biaya" books it into the statement
// as a Selisih pencocokan row dated at the statement's moment; "Simpan
// pencocokan" saves the check and only notes the difference (record_only).
// Earlier checks are listed under it. Admin sees the history only.
export function ReconcilePanel({ account: a }: { account: MoneyAccount }) {
  const { t } = useTranslation();
  const canWrite = useCanWrite();
  return (
    <DetailPage.Panel value="reconcile">
      {canWrite && a.active ? (
        <ReconcileForm account={a} />
      ) : (
        <Text textStyle="sm" color="ink.muted">
          {t(`${K}rec.readOnly`)}
        </Text>
      )}
      <ReconHistory accountId={a.id} cash={false} />
    </DetailPage.Panel>
  );
}

function ReconcileForm({ account: a }: { account: MoneyAccount }) {
  const { t } = useTranslation();
  const lang = useLang();
  const k = keysOf(typeOf(a.type) === "bank");
  const today = useMemo(() => todayYmd(), []);
  const [day, setDay] = useState<Ymd>(today);
  const [bank, setBank] = useState<number | null>(null);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [reason, setReason] = useState("");
  const [bankError, setBankError] = useState<string | undefined>();
  const [reasonError, setReasonError] = useState<string | undefined>();
  const { save, failed } = useSaveCheck(a, false);

  const isToday = sameDay(day, today);
  // The moment the check looks at (fixed per day, so the queries keep one key).
  const at = useMemo(() => statementMoment(day), [day]);
  const balanceQ = useBalanceAt(a.id, at, !isToday);
  const app = isToday ? Number(a.balance) : (balanceQ.data ?? null);
  const diff = bank === null || app === null ? null : difference(bank, app);
  const from = unixAt(day) - 24 * 60 * 60;
  const ledgerQ = useLedger(a.id, from, at + 1, diff !== null && diff !== 0);
  const causes = useMemo(() => (diff ? likelyCauses(ledgerQ.data ?? [], day, at, diff) : []), [ledgerQ.data, day, at, diff]);
  const chosen = causes.filter((c) => ticked.has(c.id));
  const left = diff === null ? null : remaining(diff, chosen);
  const toggle = (id: string) =>
    setTicked((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const run = async (book: boolean) => {
    if (bank === null) {
      setBankError(t(`${K}rec.needBalance`));
      return;
    }
    const note = [reason.trim(), ...chosen.map((c) => causeText(c, t))].filter(Boolean).join(" · ");
    if (diff !== 0 && !note) {
      setReasonError(t(`${K}rec.reasonRequired`));
      return;
    }
    await save(checkRequest({ day, today, endOfDay: unixAt(day, 23, 59, 59), actual: bank, book, note }));
    setTicked(new Set());
    setBank(null);
    setReason("");
  };
  const onError = (err: unknown) => failed(err, setReasonError);

  return (
    <>
      <CheckCard>
        <CheckRow label={t(k.date)}>
          <Box maxW="15rem" ms="auto">
            <DatePicker
              value={toDateValue(day)}
              onValueChange={({ iso }) => {
                setDay((iso && fromIsoDate(iso)) || today);
                setTicked(new Set());
              }}
              max={toDateValue(today)}
              label={t(k.date)}
            />
          </Box>
        </CheckRow>
        <CheckRow label={t(k.balance)} hint={t(k.hint)}>
          <Field.Root invalid={!!bankError} maxW="15rem" ms="auto">
            <MoneyInput
              value={bank}
              onValueChange={({ value }) => {
                setBank(value);
                setBankError(undefined);
              }}
              aria-label={t(k.balance)}
              css={{ textAlign: "end", fontWeight: "semibold" }}
            />
            <Field.ErrorText>{bankError}</Field.ErrorText>
          </Field.Root>
        </CheckRow>
        <CheckRow label={t(`${K}rec.app`)} hint={isToday ? undefined : t(`${K}rec.appAt`)}>
          {app === null ? "–" : plain(app, lang)}
        </CheckRow>
        <CheckRow label={t(`${K}rec.difference`)} strong>
          <DifferenceValue value={diff} />
        </CheckRow>
        {chosen.length > 0 && (
          <CheckRow label={t(`${K}rec.left`)} strong>
            <DifferenceValue value={left} />
          </CheckRow>
        )}
      </CheckCard>

      {causes.length > 0 && (
        <>
          <Heading as="h3" textStyle="sm" fontWeight="semibold" color="ink" mb="1">
            {t(`${K}rec.causes`)}
          </Heading>
          <CauseList causes={causes} ticked={ticked} onToggle={toggle} />
        </>
      )}

      {diff !== null && diff !== 0 && (
        <ReasonField
          value={reason}
          onChange={(v) => {
            setReason(v);
            setReasonError(undefined);
          }}
          error={reasonError}
        />
      )}

      <Flex gap="2" justify="flex-end" wrap="wrap" mt="4">
        {diff !== null && diff !== 0 && (
          <BusyButton variant="outline" size="sm" onClick={() => run(true)} onError={onError}>
            {t(diff < 0 ? `${K}rec.asFee` : `${K}rec.asIncome`)}
          </BusyButton>
        )}
        <BusyButton colorPalette="brand" size="sm" onClick={() => run(false)} onError={onError}>
          <CheckIcon />
          {t(`${K}rec.save`)}
        </BusyButton>
      </Flex>
    </>
  );
}
