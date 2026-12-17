import { periodLabel, periodLine, statementTexts, useTexts } from "@wargasipil/san-ui-kit";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router";

import { useAppTitle } from "../../queries/settings";
import { useCanWrite } from "../cashBank/access";
import { useLang } from "../suppliers/format";
import { calkSheet } from "./csv";
import { balanceSheetModel } from "./models/balanceSheet";
import { calkModel } from "./models/calk";
import { cashFlowModel } from "./models/cashFlow";
import { equityModel } from "./models/equity";
import { profitLossModel } from "./models/profitLoss";
import { GeneralNoteDialog } from "./parts/GeneralNoteDialog";
import { NotesView } from "./parts/NotesView";
import { PageBreak } from "./parts/PrintCopy";
import { StatementView } from "./parts/StatementView";
import { flowRange } from "./period";
import { useStatements, useStatementSettings } from "./queries";
import { StatementPage } from "./StatementPage";
import { useLabels } from "./useLabels";
import { useStatementPeriod } from "./useStatementPeriod";

// NotesPage is the Catatan atas Laporan Keuangan (CaLK) of the period on
// screen (no compare column): notes 1 Umum and 2 Ikhtisar kebijakan
// akuntansi, then one note per statement line (calkModel). A statement's
// "(Cat. n)" amount lands here on #note-n. The owner edits note 1.
// Download PDF prints the whole package in one go: Posisi keuangan, Laba
// rugi, Arus kas, Perubahan ekuitas, then the CaLK, each on a new page, under
// one letterhead and signature.
export default function NotesPage() {
  const { t } = useTranslation();
  const lang = useLang();
  const texts = useTexts(statementTexts);
  const company = useAppTitle();
  const labels = useLabels();
  const canWrite = useCanWrite();
  const location = useLocation();
  const sp = useStatementPeriod(false);
  const query = useStatements([flowRange(sp.period)]);
  const settingsQ = useStatementSettings();
  const [editing, setEditing] = useState({ open: false, n: 0 });

  const res = query.data?.[0];
  const settings = settingsQ.data;
  const period = periodLine(sp.period, texts);
  const footer = [t("v2.reports.notes.sakEmkm")];
  const heading = t("v2.reports.notes.heading");
  const column = sp.columns[0];

  const notes = useMemo(
    () => res && settings && calkModel(labels, { statements: res, settings, company, period: periodLabel(sp.period, lang), lang }),
    [res, settings, labels, company, sp.period, lang],
  );

  // A link to a note scrolls to it once the notes are on screen.
  useEffect(() => {
    if (!notes || !location.hash) return;
    document.getElementById(location.hash.slice(1))?.scrollIntoView({ block: "start" });
  }, [notes, location.hash]);

  const view = notes && (
    <NotesView
      notes={notes}
      company={company}
      heading={heading}
      period={period}
      footer={footer}
      onEditGeneral={canWrite && settings ? () => setEditing((e) => ({ open: true, n: e.n + 1 })) : undefined}
    />
  );

  // The printed package: the four statements of the period, then the notes.
  const print =
    notes && res && column ? (
      <>
        {res.balance && (
          <StatementView
            model={balanceSheetModel(labels, [{ column, data: res.balance }])}
            company={company}
            heading={t("v2.reports.balanceSheet.heading")}
            period={periodLine(sp.period, texts, true)}
            notes={footer}
          />
        )}
        {res.income && (
          <PageBreak>
            <StatementView model={profitLossModel(labels, [{ column, data: res.income }])} company={company} heading={t("v2.reports.profitLoss.heading")} period={period} notes={footer} />
          </PageBreak>
        )}
        {res.cashFlow && (
          <PageBreak>
            <StatementView model={cashFlowModel(labels, [{ column, data: res.cashFlow }])} company={company} heading={t("v2.reports.cashFlow.heading")} period={period} notes={footer} />
          </PageBreak>
        )}
        {res.equity && (
          <PageBreak>
            <StatementView model={equityModel(labels, [{ column, data: res.equity }])} company={company} heading={t("v2.reports.equity.heading")} period={period} notes={footer} />
          </PageBreak>
        )}
        <PageBreak>
          <NotesView notes={notes} company={company} heading={heading} period={period} footer={footer} />
        </PageBreak>
      </>
    ) : undefined;

  return (
    <>
      <StatementPage
        page="notes"
        sp={sp}
        query={query}
        custom={{ view, print, sheet: notes ? (s) => calkSheet(notes, s) : undefined }}
      />
      {settings && (
        <GeneralNoteDialog
          key={`general-${editing.n}`}
          open={editing.open}
          onOpenChange={({ open }) => setEditing((e) => ({ ...e, open }))}
          settings={settings}
        />
      )}
    </>
  );
}
