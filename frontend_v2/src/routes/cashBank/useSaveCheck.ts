import { notify } from "@wargasipil/san-ui-kit";
import { useTranslation } from "react-i18next";

import { errorCode } from "../../lib/errors";
import { serverFieldError } from "../../lib/formErrors";
import { K, money, useLang } from "./format";
import type { MoneyAccount } from "./model";
import { useReconcile } from "./queries";
import type { CheckRequest } from "./reconcile";

// useSaveCheck saves a reconciliation or a cash count (ReconcileAccount: as
// of the statement's moment, booked or only recorded, a count with its
// notes) and says how it went: "cocok", the difference written into the
// statement as a Selisih pencocokan row, or the difference only noted. The
// write refreshes every "money" query (the warning clears, the history
// grows). A refusal lands on the reason field (finance.note_required) or is
// the failed-save toast (finance.period_closed for a booked difference in a
// closed period, ...).
export function useSaveCheck(account: MoneyAccount, cash: boolean) {
  const { t } = useTranslation();
  const lang = useLang();
  const reconcile = useReconcile();

  const save = async (c: CheckRequest) => {
    const res = await reconcile.mutateAsync({
      accountId: account.id,
      statementAt: BigInt(c.statementAt),
      actualBalance: BigInt(c.actualBalance),
      recordOnly: c.recordOnly,
      cashCount: c.cashCount.map((l) => ({ denomination: BigInt(l.denomination), count: BigInt(l.count) })),
      note: c.note,
    });
    const diff = Number(res.difference);
    const amount = money(diff, lang);
    if (diff === 0) notify(t(cash ? `${K}count.saved` : `${K}rec.saved`, { name: account.name }), "success");
    else if (!c.recordOnly) notify(t(`${K}rec.recorded`, { diff: amount }), "success");
    else notify(t(cash ? `${K}count.savedDiff` : `${K}rec.savedDiff`, { name: account.name, diff: amount }), "warning");
  };

  const failed = (err: unknown, onNote?: (message: string) => void) => {
    const fe = serverFieldError(err);
    if (fe.field === "note" && onNote) {
      onNote(fe.message);
      return;
    }
    notify.failed({ title: t("v2.saveFailed"), description: fe.message, code: errorCode(err), error: err });
  };

  return { save, failed };
}
