import { Textarea } from "@chakra-ui/react";
import { confirm, FormDialog, longDate, statementTexts, type StatementTranslations, useTexts } from "@wargasipil/san-ui-kit";
import { notify } from "../../lib/notify";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";

import { useAuth } from "../../lib/auth";
import { serverFieldError } from "../../lib/formErrors";
import { canManageMoney } from "../../lib/roles";
import { FormField } from "../cashBank/parts/FormField";
import { useLang } from "../suppliers/format";
import { closableFrom, closeThrough, isFinal, isOver, reopenThrough } from "./period";
import { useBooks, useCloseBooks, useReopenBooks } from "./queries";
import type { StatementPeriodState } from "./useStatementPeriod";

// run turns a server refusal (finance.close_date_invalid,
// finance.books_already_closed, permission denied, ...) into the translated
// sentence the kit's confirm shows in its failure toast.
async function run(fn: () => Promise<unknown>) {
  try {
    await fn();
  } catch (err) {
    throw new Error(serverFieldError(err).message);
  }
}

export interface BookActions {
  final: boolean;
  // onClosePeriod / onReopen are the owner's only (undefined hides them).
  onClosePeriod?(): void;
  onReopen?(): Promise<void>;
  // translations: the kit's reopen question, worded for this period.
  translations: StatementTranslations;
  // dialog is the reopen reason dialog, rendered once by the page.
  dialog: ReactNode;
}

interface ReopenState {
  open: boolean;
  n: number;
}

// REOPEN_DELAY_MS lets the kit's reopen question finish closing.
const REOPEN_DELAY_MS = 350;

// ReopenDialog asks why the books are reopened (required: the server logs it
// with the BookClosing row) and moves the closing back to the day before the
// period starts.
function ReopenDialog({ state, onOpenChange, through, startText }: { state: ReopenState; onOpenChange(open: boolean): void; through: string; startText: string }) {
  const { t } = useTranslation();
  const reopen = useReopenBooks();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | undefined>();
  return (
    <FormDialog
      open={state.open}
      onOpenChange={({ open }) => onOpenChange(open)}
      size="sm"
      title={t("v2.reports.reopen.reasonTitle")}
      description={t("v2.reports.reopen.text", { date: startText })}
      saveLabel={t("v2.reports.reopen.confirm")}
      cancelLabel={t("common.cancel")}
      onSubmit={async () => {
        if (!reason.trim()) {
          setError(t("v2.reports.reopen.reasonRequired"));
          return false;
        }
        await reopen.mutateAsync({ closedThrough: through, reason: reason.trim() });
        notify(t("v2.reports.reopen.done", { date: startText }), "success");
      }}
      onError={(err) => {
        const fe = serverFieldError(err);
        if (fe.field === "reason") setError(fe.message);
        else notify.failed({ title: t("v2.saveFailed"), description: fe.message, error: err });
      }}
    >
      <FormField label={t("v2.reports.reopen.reason")} required error={error}>
        <Textarea
          value={reason}
          onChange={(e) => {
            setReason(e.target.value);
            setError(undefined);
          }}
          rows={2}
          placeholder={t("v2.reports.reopen.reasonPlaceholder")}
        />
      </FormField>
    </FormDialog>
  );
}

// useBookActions is Tutup buku and Buka kembali of the period on screen (kit
// guidelines, "Financial statements", rule 5), on Keuangan's GetBooks /
// CloseBooks / ReopenBooks. The statement is Final (lock icon + badge) when
// the books are closed through its last day or later. Closing (the owner)
// goes through the period's last day, only once the period is over (before
// that it says from which day it can), and asks first. Reopening (the
// owner, on a Final period) asks first, then asks why, and moves the
// closing back to the day before the period starts (so later periods open
// too). Closing only blocks back-dated money postings by hand
// (finance.period_closed): the numbers are still computed, as the question
// says. Admin sees the Final badge without the actions.
export function useBookActions(sp: StatementPeriodState): BookActions {
  const { t } = useTranslation();
  const lang = useLang();
  const texts = useTexts(statementTexts);
  const { user } = useAuth();
  const owner = canManageMoney(user?.role);
  const books = useBooks();
  const close = useCloseBooks();
  const [reopen, setReopen] = useState<ReopenState>({ open: false, n: 0 });
  const p = sp.period;
  const final = isFinal(p, books.data ?? "");
  const startText = longDate(p.start, lang);

  const onClosePeriod = () => {
    if (!isOver(p, sp.today)) {
      notify(t("v2.reports.close.notOver", { date: longDate(closableFrom(p), lang) }), "info");
      return;
    }
    const through = closeThrough(p);
    const date = longDate(p.end, lang);
    void confirm({
      title: t("v2.reports.close.title", { date }),
      description: t("v2.reports.close.text", { date }),
      confirmLabel: texts.text("closePeriod"),
      cancelLabel: t("common.cancel"),
      onConfirm: async () => {
        await run(() => close.mutateAsync(through));
        notify(t("v2.reports.close.done", { date }), "success");
      },
    });
  };

  const dialog = (
    <ReopenDialog
      key={`reopen-${reopen.n}`}
      state={reopen}
      onOpenChange={(open) => setReopen((s) => ({ ...s, open }))}
      through={reopenThrough(p)}
      startText={startText}
    />
  );

  return {
    final,
    onClosePeriod: owner && books.isSuccess ? onClosePeriod : undefined,
    // The kit asks "Buka kembali periode ini?" first and runs this on yes;
    // the reason dialog opens once that question has closed (opened at
    // once, the question's closing click counts as a click outside it and
    // shuts it again).
    onReopen: owner
      ? async () => {
          window.setTimeout(() => setReopen((s) => ({ open: true, n: s.n + 1 })), REOPEN_DELAY_MS);
        }
      : undefined,
    translations: { reopenText: t("v2.reports.reopen.text", { date: startText }) },
    dialog,
  };
}
