import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  backupClient,
  connectorClient,
  settingsClient,
  unitClient,
  warehouseClient,
} from "../../lib/clients";
import { settingsKeys } from "../../queries/settings";
import {
  fromServer,
  generalRequest,
  logoFromServer,
  type LogoDraft,
  paperWidth,
  type pendingWrites,
  scheduleRequest,
  type ShopSettings,
  DOWNLOAD_POLL_MS,
  downloadRunning,
  UPDATE_QUERY,
} from "./model";

// Pengaturan's server state. Every key starts with "settings" so a save
// refreshes the branding / business mode the shell reads too.

export const BACKUP_PAGE = 25;
export const UNIT_PAGE = 50;
export const BRANCH_PAGE = 50;

export const setKeys = {
  form: ["settings", "form"] as const,
  info: ["settings", "printingInfo"] as const,
  connectors: ["settings", "connectors"] as const,
  tunnel: ["settings", "tunnel"] as const,
  phone: ["settings", "phoneApp"] as const,
  phoneUpdate: ["settings", "phoneAppUpdate"] as const,
  update: ["settings", "update"] as const,
  backups: (page: number) => ["settings", "backups", page] as const,
  backupInfo: ["settings", "backups", "info"] as const,
  units: (page: number) => ["settings", "units", page] as const,
  // Under "warehouses" so the warehouse pages' writes refresh it too.
  branches: ["warehouses", "settingsBranches"] as const,
};

// useSavedSettings reads the three things the page form edits and turns them
// into one ShopSettings (what Batalkan returns to).
export function useSavedSettings() {
  return useQuery({
    queryKey: setKeys.form,
    queryFn: async (): Promise<ShopSettings> => {
      const [s, r, p, b, logo] = await Promise.all([
        settingsClient.getSettings({}),
        settingsClient.getReceiptSettings({}),
        settingsClient.getPrintTarget({}),
        backupClient.getBackupSettings({}),
        settingsClient.getReceiptLogo({}),
      ]);
      const st = s.settings;
      return fromServer(
        {
          lowStockThreshold: st?.lowStockThreshold ?? 10,
          appTitle: st?.appTitle ?? "",
          refundWindowDays: st?.refundWindowDays ?? 7,
          requirePrescription: st?.requirePrescription ?? true,
        },
        r,
        p,
        b.schedule,
        logo.logo,
      );
    },
  });
}

// previewLogo sends a picked file for a dry run: the server converts it
// exactly as it will on Simpan and answers with the 1-bit previews, storing
// nothing. A refused file throws (its token says why).
export async function previewLogo(file: File, seq: number): Promise<LogoDraft> {
  const image = new Uint8Array(await file.arrayBuffer());
  const res = await settingsClient.uploadReceiptLogo({ image, dryRun: true });
  const draft = logoFromServer(res.logo, `new:${seq}`, image);
  if (!draft) throw new Error("receipt_logo.not_an_image");
  return draft;
}

export function usePrintingInfo() {
  return useQuery({ queryKey: setKeys.info, queryFn: () => settingsClient.getPrintingInfo({}) });
}

export function useConnectors(enabled: boolean) {
  return useQuery({
    queryKey: setKeys.connectors,
    queryFn: async () => (await connectorClient.listConnectors({})).connectors,
    enabled,
    refetchInterval: enabled ? 10_000 : false,
  });
}

export function useTunnel() {
  return useQuery({ queryKey: setKeys.tunnel, queryFn: () => settingsClient.getTunnelSettings({}) });
}

// enabled=false for anyone but the owner (CheckUpdate is the owner's; the
// top-bar bell asks it on every page). Kept 30 min and not refetched on focus
// (UPDATE_QUERY); "Periksa lagi" is useForceUpdateCheck.
//
// pollDownload (Pembaruan only, never the bell): while the background update
// download runs, ask once a second so the progress bar moves (v2.0.2, P5).
// The server answers from its cache, so this costs GitHub nothing.
export function useUpdateInfo(enabled = true, pollDownload = false) {
  return useQuery({
    queryKey: setKeys.update,
    queryFn: () => settingsClient.checkUpdate({}),
    enabled,
    ...UPDATE_QUERY,
    refetchInterval: pollDownload
      ? (query) => (downloadRunning(query.state.data?.download) ? DOWNLOAD_POLL_MS : false)
      : false,
    meta: { silentError: true },
  });
}

// "Periksa lagi": asks the server to skip its cache (force) and puts the
// answer where the bell and Pembaruan read it.
export function useForceUpdateCheck() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => settingsClient.checkUpdate({ force: true }),
    onSuccess: (res) => qc.setQueryData(setKeys.update, res),
    meta: { silentError: true },
  });
}

export function useBackups(page: number) {
  return useQuery({
    queryKey: setKeys.backups(page),
    queryFn: async () => {
      const res = await backupClient.listBackups({ limit: BACKUP_PAGE, offset: page * BACKUP_PAGE });
      return { rows: res.backups, total: res.total };
    },
    placeholderData: keepPreviousData,
  });
}

export function useUnits(page: number) {
  return useQuery({
    queryKey: setKeys.units(page),
    queryFn: async () => {
      const res = await unitClient.listUnitBases({ includeInactive: false, limit: UNIT_PAGE, offset: page * UNIT_PAGE });
      return { rows: res.bases, total: res.total };
    },
    placeholderData: keepPreviousData,
  });
}

// Cabang = the shop's warehouses (Justmart's branches; the dormant branch
// tables are not used). Active ones, main first.
export function useBranches() {
  return useQuery({
    queryKey: setKeys.branches,
    queryFn: async () => {
      const res = await warehouseClient.listWarehouses({ includeInactive: false, query: "", limit: BRANCH_PAGE, offset: 0 });
      return { rows: [...res.warehouses].sort((a, b) => Number(b.isDefault) - Number(a.isDefault)), total: res.total };
    },
  });
}

// useSaveSettings stores the parts of the page that changed, in one go.
export function useSaveSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ values, parts }: { values: ShopSettings; parts: ReturnType<typeof pendingWrites> }) => {
      if (parts.general) await settingsClient.updateSettings(generalRequest(values));
      if (parts.logo === "upload" && values.logo?.upload) await settingsClient.uploadReceiptLogo({ image: values.logo.upload });
      if (parts.logo === "delete") await settingsClient.deleteReceiptLogo({});
      if (parts.receipt) {
        await settingsClient.setReceiptSettings({
          header: values.header,
          footer: values.footer,
          width: paperWidth(values.paper),
          logoEnabled: values.logoOn,
        });
      }
      if (parts.target) {
        await settingsClient.setPrintTarget({ connectorDeviceId: values.connector.trim(), printerName: values.printer.trim() });
      }
      if (parts.tunnel) await settingsClient.setTunnelSettings({ token: values.tunnelToken.trim() });
      if (parts.backup) await backupClient.setBackupSchedule(scheduleRequest(values));
    },
    onSettled: () => qc.invalidateQueries({ queryKey: settingsKeys.all }),
    meta: { silentError: true },
  });
}

export function useClearTunnel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => settingsClient.setTunnelSettings({ token: "" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: setKeys.tunnel }),
  });
}

// Pengaturan ▸ Aplikasi HP (card JMF-QR): the QR's addresses, and saving the
// remote address. The error stays on the field (silentError).
export function usePhoneApp() {
  return useQuery({ queryKey: setKeys.phone, queryFn: () => settingsClient.getPhoneAppConnect({}) });
}

export function useSetPhoneRemote() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (remoteUrl: string) => settingsClient.setPhoneAppRemoteUrl({ remoteUrl }),
    meta: { silentError: true },
    onSuccess: () => qc.invalidateQueries({ queryKey: setKeys.phone }),
  });
}

// The phone app's newest release (card JMF17): GitHub app-vX.Y.Z or the APK
// copy in the shop's install folder; "Periksa lagi" skips the server's cache.
export function usePhoneAppUpdate() {
  return useQuery({
    queryKey: setKeys.phoneUpdate,
    queryFn: () => settingsClient.getPhoneAppUpdate({}),
    meta: { silentError: true },
  });
}

export function usePhoneAppRecheck() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => settingsClient.getPhoneAppUpdate({ force: true }),
    onSuccess: (res) => qc.setQueryData(setKeys.phoneUpdate, res),
    meta: { silentError: true },
  });
}

export function useCreateBackup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => backupClient.createBackup({}),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["settings", "backups"] }),
  });
}

// The schedule's last run / next run and whether this server can restore.
export function useBackupInfo() {
  return useQuery({ queryKey: setKeys.backupInfo, queryFn: () => backupClient.getBackupSettings({}) });
}

export function useUploadBackup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (file: File) =>
      backupClient.uploadBackup({ fileName: file.name, content: new Uint8Array(await file.arrayBuffer()) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["settings", "backups"] }),
    meta: { silentError: true },
  });
}

// downloadBackup saves one backup's file through the browser.
export async function downloadBackup(name: string) {
  const res = await backupClient.downloadBackup({ name });
  const url = URL.createObjectURL(new Blob([res.content as Uint8Array<ArrayBuffer>]));
  const a = document.createElement("a");
  a.href = url;
  a.download = res.fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function useDeleteBackup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => backupClient.deleteBackup({ name }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["settings", "backups"] }),
  });
}

// silent: the screen shows the refusal itself (a taken name on its field).
function useUnitWrite<V>(fn: (v: V) => Promise<unknown>, silent = false) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => qc.invalidateQueries({ queryKey: ["settings", "units"] }),
    meta: silent ? { silentError: true } : undefined,
  });
}

export const useCreateBase = () => useUnitWrite((name: string) => unitClient.createUnitBase({ name: name.trim() }), true);
export const useArchiveBase = () => useUnitWrite((id: string) => unitClient.archiveUnitBase({ id }));
export const useCreateDerivative = () =>
  useUnitWrite(
    (v: { baseUnitId: string; name: string; factor: bigint }) =>
      unitClient.createUnitDerivative({ baseUnitId: v.baseUnitId, name: v.name.trim(), factor: v.factor, sortOrder: 0 }),
    true,
  );
export const useArchiveDerivative = () => useUnitWrite((id: string) => unitClient.archiveUnitDerivative({ id }));

// Perbarui sekarang / Coba lagi: starts (or joins) the server's background
// download and returns at once; its progress lands in the update query, which
// Pembaruan then polls (useUpdateInfo pollDownload).
export function useApplyUpdate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => settingsClient.applyUpdate({ restart: false, background: true }),
    onSuccess: (res) =>
      qc.setQueryData(setKeys.update, (old: Awaited<ReturnType<typeof settingsClient.checkUpdate>> | undefined) =>
        old ? { ...old, download: res.download } : old,
      ),
  });
}

export function useRevertUpdate() {
  return useMutation({ mutationFn: () => settingsClient.revertUpdate({}) });
}
