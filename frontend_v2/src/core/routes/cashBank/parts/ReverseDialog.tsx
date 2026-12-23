import { Textarea } from "@chakra-ui/react";
import { FormDialog } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { K, money, unixDayText, useLang } from "../format";
import { EntryKind, type MoneyTxn } from "../model";
import { useReverseEntry } from "../queries";
import { showServerError } from "../serverErrors";
import { describe } from "../words";
import { FormField } from "./FormField";

export interface ReverseDialogProps {
  open: boolean;
  onOpenChange(details: { open: boolean }): void;
  // txn is the row being cancelled (kept while the dialog closes).
  txn: MoneyTxn | null;
}

// ReverseDialog is "Batalkan transaksi": it names the row (what, amount,
// day), says both rows stay on the statement, and asks why (required; the
// cancellation's note). ReverseEntry books the opposite row now; a transfer
// is undone whole (both legs and its fee). A refusal without a field here
// (finance.entry_already_reversed, finance.period_closed...) is the toast.
export function ReverseDialog({ open, onOpenChange, txn }: ReverseDialogProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const reverse = useReverseEntry();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | undefined>();
  if (!txn) return null;
  const what = describe(txn, t).main;
  const transfer = txn.kind === EntryKind.TRANSFER || txn.kind === EntryKind.TRANSFER_FEE;

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      size="sm"
      title={t(`${K}reverse.title`)}
      description={t(transfer ? `${K}reverse.textTransfer` : `${K}reverse.text`, {
        what,
        amount: money(txn.amount < 0n ? -txn.amount : txn.amount, lang),
        date: unixDayText(txn.occurredAt, lang),
      })}
      saveLabel={t(`${K}reverse.confirm`)}
      cancelLabel={t("common.cancel")}
      onSubmit={async () => {
        if (!reason.trim()) {
          setError(t(`${K}reverse.reasonRequired`));
          return false;
        }
        await reverse.mutateAsync({ entryId: txn.id, note: reason.trim() });
        notify(t(`${K}reverse.done`, { what }), "success");
      }}
      onError={(err) => showServerError(err, { note: "reason" }, (_, m) => setError(m), t)}
    >
      <FormField label={t(`${K}reverse.reason`)} required error={error}>
        <Textarea
          value={reason}
          onChange={(e) => {
            setReason(e.target.value);
            setError(undefined);
          }}
          rows={2}
          placeholder={t(`${K}reverse.reasonPlaceholder`)}
        />
      </FormField>
    </FormDialog>
  );
}
