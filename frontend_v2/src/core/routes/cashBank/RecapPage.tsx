import { AppShell, PageHeader } from "@wargasipil/san-ui-kit";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { K } from "./format";
import { RecapView } from "./parts/RecapView";
import { LIST } from "./useAccountActions";

// RecapPage is Rekap kas & bank (/cash-bank/recap; the old Keuangan ›
// Laporan, whose /finance/report link opens it): money in and out of every
// account, or of one picked, per day or month over a range, and where each
// account closed. Managers (the page gate of Kas & bank); it only reads.
export default function RecapPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  return (
    <AppShell.Page back={{ href: LIST, onClick: () => navigate(LIST) }} title={t(`${K}recap.title`)}>
      <PageHeader.Root>
        <PageHeader.Title>{t(`${K}recap.title`)}</PageHeader.Title>
        <PageHeader.Description>{t(`${K}recap.description`)}</PageHeader.Description>
      </PageHeader.Root>
      <RecapView />
    </AppShell.Page>
  );
}
