import { AppShell, PageHeader, SettingsPage, type SettingsSectionGroup, useUnsavedGuard } from "@wargasipil/san-ui-kit";
import { notify } from "../../lib/notify";
import { DatabaseBackupIcon, DownloadIcon, GitBranchIcon, GlobeIcon, PrinterIcon, RulerIcon, SmartphoneIcon, StoreIcon, VaultIcon } from "lucide-react";
import { Fragment, type ReactNode, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useBlocker, useSearchParams } from "react-router";

import { describeError, errorCode } from "../../lib/errors";
import { usePack } from "../../pack/active";
import { useAppTitle } from "../../queries/settings";
import { lastBackup, readSection, sectionGroups, type SectionId } from "./model";
import { BackupsSection } from "./parts/BackupsSection";
import { BranchesSection } from "./parts/BranchesSection";
import { K } from "./parts/Controls";
import { GeneralSection } from "./parts/GeneralSection";
import { PhoneAppSection } from "./parts/PhoneAppSection";
import { PrintingSection } from "./parts/PrintingSection";
import { RemoteSection } from "./parts/RemoteSection";
import { UnitsSection } from "./parts/UnitsSection";
import { UpdatesSection } from "./parts/UpdatesSection";
import { TillSection } from "../shifts/parts/TillSettings";
import { useBackups, useBranches, useSavedSettings, useTunnel, useUpdateInfo } from "./queries";
import { useSettingsForm } from "./useSettingsForm";

const icons: Record<SectionId, ReactNode> = {
  general: <StoreIcon />,
  branches: <GitBranchIcon />,
  units: <RulerIcon />,
  printing: <PrinterIcon />,
  till: <VaultIcon />,
  phone: <SmartphoneIcon />,
  backups: <DatabaseBackupIcon />,
  remote: <GlobeIcon />,
  updates: <DownloadIcon />,
};

// SettingsScreen is Pengaturan (OWNER), the kit's shop-settings example on
// Justmart's settings: the grouped section menu (phones: the list with each
// section's current value, a section opens full screen), each section a
// stack of white cards, saved per page with the dark unsaved bar. Switching
// section or leaving the page with unsaved changes asks first. The open
// section sits in the URL (?section=backups).
export default function SettingsScreen() {
  const { t, i18n } = useTranslation();
  const [params, setParams] = useSearchParams();
  // A pack may add sections (Pack.settingsSections); they open at their id.
  const packSections = usePack().settingsSections ?? [];
  const read = (v: string | null | undefined): string | null => readSection(v) ?? packSections.find((p) => p.id === v)?.id ?? null;
  const section = read(params.get("section"));
  const shown: string = section ?? "general";
  const savedQ = useSavedSettings();
  const form = useSettingsForm(savedQ.data);
  const guard = useUnsavedGuard(form.changes);
  const brand = useAppTitle();

  // Summaries for the phone list.
  const branches = useBranches();
  const backups = useBackups(0);
  const tunnel = useTunnel();
  const update = useUpdateInfo();

  const groups = useMemo<SettingsSectionGroup[]>(() => {
    const summary = (id: SectionId): string | undefined => {
      switch (id) {
        case "general":
          return brand;
        case "branches":
          return branches.data ? String(branches.data.total) : undefined;
        case "backups": {
          if (!backups.data) return undefined;
          const last = lastBackup(backups.data.rows.map((b) => Number(b.createdAt)), new Date());
          if (last.kind === "never") return t(`${K}bk.never`);
          const loc = i18n.language === "en" ? "en-GB" : "id-ID";
          return last.kind === "today"
            ? t(`${K}bk.today`, { time: last.at.toLocaleTimeString(loc, { hour: "2-digit", minute: "2-digit" }) })
            : last.at.toLocaleDateString(loc, { day: "numeric", month: "short" });
        }
        case "remote":
          return tunnel.data ? (tunnel.data.active ? t(`${K}rm.active`) : t(`${K}rm.off`)) : undefined;
        case "updates":
          return update.data?.currentVersion
            ? update.data.currentVersion === "dev"
              ? "dev"
              : t(`${K}v`, { v: update.data.currentVersion })
            : undefined;
        default:
          return undefined;
      }
    };
    return sectionGroups.map((g) => ({
      label: t(`${K}group.${g.group}`),
      items: [
        ...g.ids.map((id) => ({ value: id, label: t(`${K}sec.${id}`), icon: icons[id], summary: summary(id) })),
        ...packSections.filter((p) => p.group === g.group).map((p) => ({ value: p.id, label: t(p.labelKey), icon: p.icon })),
      ],
    }));
  }, [t, i18n.language, brand, branches.data, backups.data, tunnel.data, update.data, packSections]);

  const go = async (next: string | null) => {
    if (!(await guard.ask())) return;
    form.discard();
    setParams(next ? { section: next } : {}, { replace: true });
  };

  // Leaving Pengaturan for another page with unsaved changes asks too.
  const blocker = useBlocker(({ currentLocation, nextLocation }) => form.changes > 0 && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (blocker.state !== "blocked") return;
    void guard.ask().then((ok) => (ok ? blocker.proceed() : blocker.reset()));
  }, [blocker, guard]);

  const save = async () => {
    try {
      if (await form.submit()) notify(t(`${K}saved`), "success");
      else notify(t(`${K}notSaved`), "warning");
    } catch (err) {
      notify.failed({ title: t(`${K}saveFailed`), description: describeError(err), code: errorCode(err), error: err });
    }
  };

  return (
    <AppShell.Page bottomBar={form.changes === 0}>
      <PageHeader.Root display={{ base: section ? "none" : undefined, md: "flex" }}>
        <PageHeader.Title>{t(`${K}title`)}</PageHeader.Title>
        <PageHeader.Description>{t(`${K}description`)}</PageHeader.Description>
      </PageHeader.Root>
      <SettingsPage.Root sections={groups} value={section} onValueChange={({ value }) => void go(read(value))} maxW={{ lg: "68rem" }}>
        {shown === "general" && <GeneralSection form={form} />}
        {shown === "branches" && <BranchesSection />}
        {shown === "units" && <UnitsSection />}
        {shown === "printing" && <PrintingSection form={form} />}
        {shown === "till" && <TillSection />}
        {shown === "phone" && <PhoneAppSection onOpenRemote={() => void go("remote")} />}
        {shown === "backups" && <BackupsSection form={form} />}
        {shown === "remote" && <RemoteSection form={form} />}
        {shown === "updates" && <UpdatesSection />}
        {packSections.map((p) => shown === p.id && <Fragment key={p.id}>{p.render()}</Fragment>)}
        <SettingsPage.UnsavedBar count={form.changes} onDiscard={form.discard} onSave={save} />
      </SettingsPage.Root>
    </AppShell.Page>
  );
}
