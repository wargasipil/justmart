import { Text, useBreakpointValue } from "@chakra-ui/react";
import { AppShell, isoDate, PageHeader } from "@wargasipil/san-ui-kit";
import { notify } from "../../lib/notify";
import { useNavigate } from "react-router";

import { useAuth } from "../../lib/auth";
import { Role } from "@gen/auth_iface/v1/policy_pb";
import { type ChartProps, dailyPoints, productPoints, userPoints } from "./model/chartData";
import { csvName, csvText, downloadCsv } from "./model/csv";
import { number } from "./model/format";
import { shortRange } from "./model/period";
import { toggled } from "./model/view";
import { DesktopView } from "./parts/DesktopView";
import { PhoneView } from "./parts/PhoneView";
import { MAX_ROWS } from "./queries";
import { csvOf, tablesOf } from "./tables";
import { useAnalytics } from "./useAnalytics";
import { useWords } from "./words";

// AnalyticsPage is Analitik (owner and admin; design D9, built from the kit's
// Analytics example): how the shop sold in a period, for looking (the formal
// reports stay under Laporan). Three views as tabs: Harian (four tiles
// against the period before, then sold as bars and profit as a line per day /
// week / month, or the same numbers as a table), Produk and Pengguna
// (sortable tables in one white card; a row opens that product's or that
// person's page). One toolbar: the period (quick choices or a range of one's
// own), Hari / Minggu / Bulan, Grafik / Tabel, and "..." with Kolom and
// Ekspor CSV. The view is in the URL (?view=products); the old
// /analytics/<page> links open the matching view.
export default function AnalyticsPage() {
  const words = useWords();
  const { t, lang } = words;
  const navigate = useNavigate();
  const { user } = useAuth();
  const phone = useBreakpointValue({ base: true, md: false }, { ssr: false }) ?? false;
  const s = useAnalytics();
  const tables = tablesOf(s, words, phone, {
    product: (id) => navigate(`/products/${id}`),
    user: user?.role === Role.OWNER ? (id) => navigate(`/users/${id}`) : undefined,
  });
  const spec = tables[s.view];

  const chart: ChartProps = {
    title: t(s.view === "daily" ? `ana.chart.${s.grain}` : `ana.chart.${s.view}`),
    range: shortRange(s.period, lang),
    loading: s.viewQ.isPending || s.viewQ.isPlaceholderData,
    data: s.view === "daily" ? dailyPoints(s.days, s.grain, lang) : s.view === "products" ? productPoints(s.products) : userPoints(s.users),
  };

  const exportCsv = () => {
    const { header, rows } = csvOf(tables, s.view, s.hidden);
    const name = csvName([t("ana.file"), t(`ana.view.${s.view}`), isoDate(s.period.start), isoDate(s.period.end)]);
    downloadCsv(name, csvText(header, rows));
    notify(t("ana.exported", { n: number(rows.length, lang) }), "success", name);
  };

  const body = phone ? (
    <PhoneView s={s} tables={tables} chart={chart} onExport={exportCsv} />
  ) : (
    <DesktopView
      s={s}
      tables={tables}
      chart={chart}
      more={{
        columns: spec.columns.slice(1).map((c) => ({ key: c.key, header: c.header })),
        hidden: s.hidden,
        onToggle: (key) => s.setHidden(toggled(s.hidden, key)),
        onExport: exportCsv,
      }}
    />
  );

  return (
    <AppShell.Page>
      <PageHeader.Root>
        <PageHeader.Title>{t("ana.title")}</PageHeader.Title>
        {!phone && <PageHeader.Description>{t("ana.description")}</PageHeader.Description>}
      </PageHeader.Root>
      {body}
      {s.truncated && (
        <Text textStyle="xs" color="ink.muted" mt="2" data-testid="truncated">
          {t("ana.truncated", { n: number(MAX_ROWS, lang) })}
        </Text>
      )}
    </AppShell.Page>
  );
}
