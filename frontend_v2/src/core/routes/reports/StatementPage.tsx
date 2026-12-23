import type { UseQueryResult } from "@tanstack/react-query";
import { AppShell, DatePicker, periodLabel, periodLine, StatementHeader, type StatementModel, type StatementModelOpenDetails, type StatementPrintHandle, type StatementSheet, statementTexts, toDateValue, useStatementActions, useTexts } from "@wargasipil/san-ui-kit";
import { notify } from "../../lib/notify";
import { type ReactNode, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router";

import { QueryArea } from "../../app/QueryArea";
import { useAppTitle } from "../../queries/settings";
import { useLang } from "../suppliers/format";
import { csvOf, downloadCsv, type SheetTexts, sheetOf } from "./csv";
import { noteAnchor, noteOfRow } from "./models/notes";
import { PrintCopy } from "./parts/PrintCopy";
import { StatementSkeleton } from "./parts/StatementSkeleton";
import { StatementView } from "./parts/StatementView";
import { fileName } from "./period";
import { useBookActions } from "./useBookActions";
import type { StatementPeriodState } from "./useStatementPeriod";

export type ReportPage = "balanceSheet" | "profitLoss" | "cashFlow" | "equity" | "notes";

export const NOTES_PATH = "/reports/notes";

// CustomBody is a page that is not one statement model (the CaLK): its own
// screen body, paper copy and Excel rows.
export interface CustomBody {
  // view is undefined until the data is there.
  view?: ReactNode;
  print?: ReactNode;
  sheet?(texts: Omit<SheetTexts, "changeHeading" | "checkLabel">): StatementSheet;
}

export interface StatementPageProps {
  page: ReportPage;
  // asOf: the balance sheet is as of the period's last day.
  asOf?: boolean;
  sp: StatementPeriodState;
  // query loads the columns; model is built from them (undefined until then).
  query: UseQueryResult<unknown>;
  model?: StatementModel;
  // notes go under the statement (keys under v2.reports.notes.*), after the
  // SAK EMKM line every statement has.
  notes?: readonly string[];
  // linkNotes: an amount on a line a CaLK note explains opens that note.
  linkNotes?: boolean;
  custom?: CustomBody;
}

// StatementPage is the page every statement shares (kit guidelines section 5,
// "Financial statements"): StatementHeader with the period kind (Harian /
// Mingguan / Bulanan / Tahunan), the day picker, the compare switch, the
// Final badge (lock icon) once the books are closed through the period,
// Download PDF and "..." (Excel, Tutup buku, Buka kembali for the owner);
// then the statement, full width, with the SAK EMKM / accountant line under
// it (on paper too). On phones Download PDF and "..." move to the top bar
// (AppShell.PageActions phoneOnly). The CaLK page has no compare column.
export function StatementPage({ page, asOf = false, sp, query, model, notes = [], linkNotes = false, custom }: StatementPageProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const texts = useTexts(statementTexts);
  const company = useAppTitle();
  const books = useBookActions(sp);
  const printRef = useRef<StatementPrintHandle>(null);
  const navigate = useNavigate();
  const location = useLocation();

  const heading = t(`v2.reports.${page}.heading`);
  const period = periodLine(sp.period, texts, asOf);
  const allNotes = [t("v2.reports.notes.sakEmkm"), ...notes.map((n) => t(`v2.reports.notes.${n}`))];

  // The CaLK keeps the period of the statement it was opened from.
  const openNote = linkNotes
    ? (d: StatementModelOpenDetails) => {
        const n = noteOfRow(d.id);
        navigate(`${NOTES_PATH}${location.search}${n ? `#${noteAnchor(n)}` : ""}`);
      }
    : undefined;

  const ready = custom ? custom.view !== undefined : model !== undefined;
  const downloadPdf = () => printRef.current?.print();
  const downloadExcel = () => {
    const base = { company, title: heading, period, inRupiah: texts.text("inRupiah"), labelHeading: t("v2.reports.account"), footer: allNotes };
    const sheet = custom?.sheet
      ? custom.sheet(base)
      : model && sheetOf(model, { ...base, changeHeading: texts.text("change"), checkLabel: t("v2.reports.excel.check") });
    if (!sheet) return;
    const file = fileName(t(`v2.reports.${page}.file`), sp.period);
    downloadCsv(file, csvOf(sheet));
    notify(t("v2.reports.excel.done", { file }), "success");
  };

  const actionOptions = {
    final: books.final,
    onDownloadPdf: ready ? downloadPdf : undefined,
    onDownloadExcel: ready ? downloadExcel : undefined,
    onClosePeriod: books.onClosePeriod,
    onReopen: books.onReopen,
    translations: books.translations,
  };
  const actions = useStatementActions(actionOptions);

  const body = (view: ReactNode, print: ReactNode) => (
    <>
      {view}
      <PrintCopy final={books.final} handle={printRef}>
        {print}
      </PrintCopy>
    </>
  );

  return (
    <AppShell.Page>
      <AppShell.PageActions phoneOnly main={actions.pdf} more={actions.more} />
      <StatementHeader
        {...actionOptions}
        title={t(`v2.reports.${page}.title`)}
        description={t(`v2.reports.${page}.description`)}
        kind={sp.kind}
        onKindChange={(d) => sp.setKind(d.kind)}
        period={
          <DatePicker
            value={toDateValue(sp.day)}
            max={toDateValue(sp.today)}
            label={texts.text("chooseDay")}
            onValueChange={(d) => d.value && sp.setDay({ year: d.value.year, month: d.value.month, day: d.value.day })}
          />
        }
        periodText={periodLabel(sp.period, lang)}
        compare={custom ? undefined : sp.compare}
        onCompareChange={custom ? undefined : (d) => sp.setCompare(d.compare)}
        compareLabel={custom ? undefined : texts.text("compareWith", { period: periodLabel(sp.previous, lang, asOf) })}
        topBarActions
      />
      <QueryArea query={query} skeleton={<StatementSkeleton />}>
        {() =>
          custom
            ? custom.view !== undefined && body(custom.view, custom.print)
            : model &&
              body(
                <StatementView
                  model={model}
                  company={company}
                  heading={heading}
                  period={period}
                  notes={linkNotes ? [...allNotes, t("v2.reports.notes.openNote")] : allNotes}
                  onOpen={openNote}
                />,
                <StatementView model={model} company={company} heading={heading} period={period} notes={allNotes} />,
              )
        }
      </QueryArea>
      {books.dialog}
    </AppShell.Page>
  );
}
