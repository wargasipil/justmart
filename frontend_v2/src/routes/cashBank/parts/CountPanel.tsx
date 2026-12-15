import { Flex, Heading, SimpleGrid, Text } from "@chakra-ui/react";
import { BusyButton, DetailPage, MoneyInput } from "@wargasipil/san-ui-kit";
import { CheckIcon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useCanWrite } from "../access";
import { K, plain, useLang } from "../format";
import type { MoneyAccount } from "../model";
import { cashCountLines, checkRequest, countTotal, difference, type NoteCounts, notes, readCount } from "../reconcile";
import { todayYmd } from "../time";
import { useSaveCheck } from "../useSaveCheck";
import { CheckCard } from "./CheckCard";
import { CheckRow } from "./CheckRow";
import { DifferenceValue } from "./DifferenceValue";
import { NoteRow } from "./NoteRow";
import { ReasonField } from "./ReasonField";
import { ReconHistory } from "./ReconHistory";

// CountPanel is the Hitung kas tab of a cash account: how many of each note
// (100.000 down to 1.000) and the coins as one amount, each line's total,
// then the counted total against the app's balance now and the difference (a
// green "Cocok" when they agree). The count is saved with its notes
// (ReconcileAccount's cash_count; the server adds them up as the actual
// balance), taken now. A difference needs a reason: "Catat selisih sebagai
// biaya" writes it into the statement as a Selisih pencocokan row, "Simpan
// hitungan" only notes it. Earlier counts are listed under it. Admin sees
// the history only.
export function CountPanel({ account: a }: { account: MoneyAccount }) {
  const { t } = useTranslation();
  const canWrite = useCanWrite();
  return (
    <DetailPage.Panel value="count">
      {canWrite && a.active ? (
        <CountForm account={a} />
      ) : (
        <Text textStyle="sm" color="ink.muted">
          {t(`${K}count.readOnly`)}
        </Text>
      )}
      <ReconHistory accountId={a.id} cash />
    </DetailPage.Panel>
  );
}

function CountForm({ account: a }: { account: MoneyAccount }) {
  const { t } = useTranslation();
  const lang = useLang();
  const [counts, setCounts] = useState<NoteCounts>({});
  const [coins, setCoins] = useState<number | null>(null);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | undefined>();
  const { save, failed } = useSaveCheck(a, true);
  const counted = countTotal(counts, coins);
  const app = Number(a.balance);
  const diff = difference(counted, app);

  const run = async (book: boolean) => {
    if (diff !== 0 && !reason.trim()) {
      setReasonError(t(`${K}rec.reasonRequired`));
      return;
    }
    const today = todayYmd();
    await save(checkRequest({ day: today, today, endOfDay: 0, actual: counted, book, note: reason, count: cashCountLines(counts, coins) }));
    setCounts({});
    setCoins(null);
    setReason("");
  };
  const onError = (err: unknown) => failed(err, setReasonError);

  return (
    <>
      <CheckCard py="3">
        <Heading as="h3" textStyle="sm" fontWeight="semibold" color="ink" mb="1">
          {t(`${K}count.notes`)}
        </Heading>
        <SimpleGrid columns={{ base: 1, lg: 2 }} columnGap="8">
          {notes.map((note) => (
            <NoteRow
              key={note}
              note={note}
              count={counts[note]}
              onCount={(text) => setCounts((c) => ({ ...c, [note]: readCount(text) }))}
              total={note * (counts[note] ?? 0)}
            />
          ))}
          <NoteRow
            note={null}
            field={
              <MoneyInput
                size="sm"
                currency={null}
                value={coins}
                onValueChange={({ value }) => setCoins(value)}
                aria-label={t(`${K}count.coinsLabel`)}
                css={{ textAlign: "center", fontWeight: "semibold" }}
              />
            }
            total={coins ?? 0}
          />
        </SimpleGrid>
      </CheckCard>
      <CheckCard>
        <CheckRow label={t(`${K}count.total`)}>{plain(counted, lang)}</CheckRow>
        <CheckRow label={t(`${K}rec.app`)}>{plain(app, lang)}</CheckRow>
        <CheckRow label={t(`${K}rec.difference`)} strong>
          <DifferenceValue value={diff} />
        </CheckRow>
      </CheckCard>
      {diff !== 0 && (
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
        {diff !== 0 && (
          <BusyButton variant="outline" size="sm" onClick={() => run(true)} onError={onError}>
            {t(diff < 0 ? `${K}rec.asFee` : `${K}rec.asIncome`)}
          </BusyButton>
        )}
        <BusyButton colorPalette="brand" size="sm" onClick={() => run(false)} onError={onError}>
          <CheckIcon />
          {t(`${K}count.save`)}
        </BusyButton>
      </Flex>
    </>
  );
}
