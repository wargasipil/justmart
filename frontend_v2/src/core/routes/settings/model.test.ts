import { countChanges } from "@wargasipil/san-ui-kit";
import { describe, expect, it } from "vitest";

import { BackupKind, RestoreStep } from "@gen/backup_iface/v1/backup_pb";
import { create } from "@bufbuild/protobuf";
import {
  UpdateCheckFailure,
  UpdateDownloadFailure,
  UpdateDownloadSchema,
  UpdateDownloadState,
} from "@gen/settings_iface/v1/settings_pb";

import { tunnelStatus } from "./parts/RemoteSection";
import {
  checkDerivative,
  checkLogoFile,
  checkSettings,
  fromServer,
  generalRequest,
  lastBackup,
  logoFromServer,
  logoPreview,
  MAX_LOGO_BYTES,
  pendingWrites,
  readSection,
  backupKindKey,
  scheduleRequest,
  shopNameToType,
  stepState,
  type ShopSettings,
  UPDATE_QUERY,
  updateFailureKey,
  DOWNLOAD_POLL_MS,
  downloadFailureKey,
  downloadPercent,
  downloadRunning,
  formatMB,
} from "./model";
import enTexts from "./texts.en.json";
import idTexts from "./texts.id.json";

const server = {
  lowStockThreshold: 10,
  appTitle: "Apotek Sehat",
  refundWindowDays: 7,
  requirePrescription: true,
};
const receipt = { header: "APOTEK SEHAT", footer: "", width: 48 };
const target = { connectorDeviceId: "", printerName: "" };
const saved: ShopSettings = fromServer(server, receipt, target);

describe("settings form", () => {
  it("loads the server's settings, 48 chars as 80 mm; the business type is not a setting @SET-4", () => {
    expect(saved).toMatchObject({ appTitle: "Apotek Sehat", lowStock: "10", refundDays: "7", requireRx: true, paper: "80", tunnelToken: "" });
    expect(saved).not.toHaveProperty("kind");
    expect(fromServer(server, { ...receipt, width: 32 }, target)).toMatchObject({ paper: "58" });
  });

  it("checks only what changed: a long name, numbers out of range, a pasted cloudflared command @SET-5", () => {
    expect(checkSettings(saved, saved)).toEqual({});
    const bad = { ...saved, appTitle: "x".repeat(61), lowStock: "-1", refundDays: "abc", tunnelToken: "cloudflared service install eyJhIjoiMTIzIn0" };
    const e = checkSettings(bad, saved);
    expect(e.appTitle?.key).toBe("err.titleLong");
    expect(e.lowStock?.key).toBe("err.range");
    expect(e.refundDays?.key).toBe("err.range");
    expect(e.tunnelToken?.key).toBe("err.token");
    // An odd saved value does not block saving something else.
    const odd = { ...saved, lowStock: "abc" };
    expect(checkSettings({ ...odd, footer: "Terima kasih" }, odd)).toEqual({});
    expect(checkSettings({ ...saved, tunnelToken: "eyJhIjoiMTIzNDU2Nzg5MCIsInQiOiJhYmNkZWYifQ==" }, saved)).toEqual({});
  });

  it("writes only the parts that changed, and sends the switch with General @SET-6", () => {
    expect(pendingWrites(saved, saved)).toEqual({ general: false, receipt: false, logo: "none", target: false, tunnel: false, backup: false });
    expect(pendingWrites({ ...saved, requireRx: false }, saved)).toEqual({ general: true, receipt: false, logo: "none", target: false, tunnel: false, backup: false });
    expect(pendingWrites({ ...saved, footer: "x", printer: "EPSON" }, saved)).toEqual({ general: false, receipt: true, logo: "none", target: true, tunnel: false, backup: false });
    expect(pendingWrites({ ...saved, tunnelToken: " tok " }, saved).tunnel).toBe(true);
    expect(generalRequest({ ...saved, appTitle: "  Toko  ", lowStock: " 5 ", requireRx: false })).toEqual({
      lowStockThreshold: 5,
      appTitle: "Toko",
      refundWindowDays: 7,
      requirePrescription: false,
    });
  });

  it("opens a section from the URL; the old tab paths too @SET-7", () => {
    expect(readSection("backups")).toBe("backups");
    expect(readSection("tunnel")).toBe("remote");
    expect(readSection("nope")).toBeNull();
    expect(readSection(null)).toBeNull();
  });

  it("a pack needs a name and holds more than 1 base unit @SET-8", () => {
    expect(checkDerivative("box", "10")).toEqual({});
    expect(checkDerivative("", "1")).toEqual({ name: "err.unitName", factor: "err.factor" });
    expect(checkDerivative("strip", "1.5")).toEqual({ factor: "err.factor" });
  });

  it("says why a tunnel is or is not running, and when the last backup was @SET-9", () => {
    const base = { active: false, source: "none", restartRequired: false, configured: false };
    expect(tunnelStatus(base)).toBe("statusOff");
    expect(tunnelStatus({ ...base, active: true, source: "settings", configured: true })).toBe("statusActive");
    expect(tunnelStatus({ ...base, configured: true, restartRequired: true })).toBe("statusPending");
    expect(tunnelStatus({ ...base, source: "env_off", configured: true })).toBe("statusEnvOff");
    expect(tunnelStatus({ ...base, active: true, source: "env" })).toBe("statusEnv");
    const now = new Date(2026, 11, 15, 10, 0);
    expect(lastBackup([], now)).toEqual({ kind: "never" });
    expect(lastBackup([new Date(2026, 11, 15, 2, 0).getTime() / 1000], now).kind).toBe("today");
    expect(lastBackup([new Date(2026, 11, 13, 2, 0).getTime() / 1000, new Date(2026, 11, 14, 2, 0).getTime() / 1000], now)).toMatchObject({
      kind: "day",
      at: new Date(2026, 11, 14, 2, 0),
    });
  });

  it("loads the backup schedule (default on, 02:00, 30 days) and saves it only when it changed @BACKUP-11", () => {
    expect(saved).toMatchObject({ backupAuto: true, backupTime: "02:00", backupKeep: "30" });
    const off = { ...saved, backupAuto: false, backupTime: "23:30", backupKeep: " 7 " };
    expect(pendingWrites(off, saved).backup).toBe(true);
    expect(pendingWrites(off, saved).general).toBe(false);
    expect(scheduleRequest(off)).toEqual({ schedule: { enabled: false, time: "23:30", keepDays: 7 } });
    expect(checkSettings(off, saved)).toEqual({});
    const bad = checkSettings({ ...saved, backupTime: "24:00", backupKeep: "0" }, saved);
    expect(bad.backupTime?.key).toBe("err.time");
    expect(bad.backupKeep).toEqual({ key: "err.range", vars: { min: 1, max: 365 } });
    expect(checkSettings({ ...saved, backupKeep: "366" }, saved).backupKeep).toBeDefined();
  });

  it("restore: the shop name to type, the kind of each backup, and the progress steps @BACKUP-12", () => {
    expect(shopNameToType("  Apotek Sehat ")).toBe("Apotek Sehat");
    expect(shopNameToType("")).toBe("Justmart");
    expect(backupKindKey(BackupKind.AUTO)).toBe("auto");
    expect(backupKindKey(BackupKind.PRE_RESTORE)).toBe("preRestore");
    expect(backupKindKey(BackupKind.UPLOAD)).toBe("upload");
    expect(backupKindKey(BackupKind.UNSPECIFIED)).toBe("manual");
    // Before the server reports a step, the first one is running.
    expect(stepState(RestoreStep.UNSPECIFIED, RestoreStep.WAITING, false)).toBe("active");
    expect(stepState(RestoreStep.UNSPECIFIED, RestoreStep.RESTORING, false)).toBe("todo");
    expect(stepState(RestoreStep.RESTORING, RestoreStep.SAFETY_BACKUP, false)).toBe("done");
    expect(stepState(RestoreStep.RESTORING, RestoreStep.RESTORING, false)).toBe("active");
    expect(stepState(RestoreStep.RESTORING, RestoreStep.SIGNING_OUT, false)).toBe("todo");
    expect(stepState(RestoreStep.RESTORING, RestoreStep.SIGNING_OUT, true)).toBe("done");
  });

  it("the backup the boot takes before a database upgrade has its own kind @UPG-8", () => {
    expect(backupKindKey(BackupKind.PRE_UPGRADE)).toBe("preUpgrade");
  });

  it("receipt logo: loads the stored one, Simpan uploads a picked file or deletes, the switch goes with the receipt, the preview is as wide as it prints @SET-19", () => {
    const png = new Uint8Array([137, 80, 78, 71]);
    const server58 = { width: 384, height: 70, png };
    const server80 = { width: 576, height: 105, png };
    // No logo: nothing to show, the switch on (never set).
    expect(saved.logo).toBeNull();
    expect(saved.logoOn).toBe(true);
    // A stored logo.
    const withLogo = fromServer(server, { ...receipt, logoEnabled: false }, target, undefined, { paper58: server58, paper80: server80, updatedAt: 1700000000n });
    expect(withLogo.logo).toMatchObject({ key: "saved:1700000000", p58: { width: 384, height: 70 }, p80: { width: 576, height: 105 } });
    expect(withLogo.logo?.p58.src).toBe("data:image/png;base64,iVBORw==");
    expect(withLogo.logo?.upload).toBeUndefined();
    expect(withLogo.logoOn).toBe(false);
    expect(pendingWrites(withLogo, withLogo).logo).toBe("none");

    // A picked file (dry-run preview) is an upload on Simpan.
    const picked = logoFromServer({ paper58: server58, paper80: server80, updatedAt: 0 }, "new:1", png);
    expect(picked?.upload).toBe(png);
    expect(pendingWrites({ ...saved, logo: picked }, saved)).toMatchObject({ logo: "upload", receipt: false });
    expect(pendingWrites({ ...withLogo, logo: picked }, withLogo).logo).toBe("upload");
    // Hapus = delete on Simpan; on a shop with none, nothing.
    expect(pendingWrites({ ...withLogo, logo: null }, withLogo).logo).toBe("delete");
    expect(pendingWrites({ ...saved, logo: null }, saved).logo).toBe("none");
    // The switch is part of the receipt write.
    expect(pendingWrites({ ...withLogo, logoOn: true }, withLogo)).toMatchObject({ receipt: true, logo: "none" });
    expect(countChanges({ ...withLogo, logo: picked }, withLogo)).toBe(1);

    // Preview at half size: 58 mm paper 192 px, the logo 192 x 35.
    expect(logoPreview("58", withLogo.logo!)).toMatchObject({ paperPx: 192, widthPx: 192, heightPx: 35 });
    expect(logoPreview("80", withLogo.logo!)).toMatchObject({ paperPx: 288, widthPx: 288, heightPx: 52.5 });

    // The file check before sending.
    expect(checkLogoFile({ type: "image/png", size: 1000 })).toBeUndefined();
    expect(checkLogoFile({ type: "image/jpeg", size: MAX_LOGO_BYTES })).toBeUndefined();
    expect(checkLogoFile({ type: "image/svg+xml", size: 10 })).toEqual({ key: "pr.logoErrType" });
    expect(checkLogoFile({ type: "image/png", size: MAX_LOGO_BYTES + 1 })).toEqual({ key: "pr.logoErrSize", vars: { mb: 2 } });
  });
});

describe("update check", () => {
  it("says why a check failed: only no answer blames the internet @UPD-14", () => {
    expect(updateFailureKey(UpdateCheckFailure.OFFLINE)).toBe("checkFailed");
    expect(updateFailureKey(UpdateCheckFailure.RATE_LIMITED)).toBe("checkBusy");
    expect(updateFailureKey(UpdateCheckFailure.NOT_FOUND)).toBe("checkBroken");
    expect(updateFailureKey(UpdateCheckFailure.SERVER)).toBe("checkBroken");
    expect(updateFailureKey(UpdateCheckFailure.UNSPECIFIED)).toBe("checkBroken");
    const id = idTexts.up as Record<string, string>;
    expect(id.checkFailed).toBe("Tidak bisa menghubungi server pembaruan. Periksa internet lalu coba lagi.");
    expect(id.checkBusy).toBe("Server pembaruan sedang sibuk. Coba lagi beberapa menit lagi.");
    expect(id.checkBroken).toBe("Server pembaruan sedang bermasalah. Coba lagi nanti.");
    expect(id.notesLink).toBe("Lihat catatan rilis");
    const en = enTexts.up as Record<string, string>;
    for (const key of ["checkFailed", "checkBusy", "checkBroken", "notesLink"]) expect(en[key]).toBeTruthy();
  });

  it("the bell's update query is kept 30 minutes and not refetched on window focus @UPD-17", () => {
    expect(UPDATE_QUERY.staleTime).toBe(30 * 60_000);
    expect(UPDATE_QUERY.refetchOnWindowFocus).toBe(false);
  });
});

describe("the background update download (v2.0.2, card P5)", () => {
  const dl = (init: Parameters<typeof create<typeof UpdateDownloadSchema>>[1]) => create(UpdateDownloadSchema, init);

  it("polls only while the download runs, and shows MB done / total @UPD-27", () => {
    expect(DOWNLOAD_POLL_MS).toBe(1000);
    expect(downloadRunning(undefined)).toBe(false);
    expect(downloadRunning(dl({ state: UpdateDownloadState.DOWNLOADING }))).toBe(true);
    expect(downloadRunning(dl({ state: UpdateDownloadState.VERIFYING }))).toBe(true);
    expect(downloadRunning(dl({ state: UpdateDownloadState.STAGED }))).toBe(false);
    expect(downloadRunning(dl({ state: UpdateDownloadState.FAILED }))).toBe(false);
    expect(downloadRunning(dl({}))).toBe(false);

    expect(downloadPercent(dl({ bytesDone: 5_200_000n, bytesTotal: 17_800_000n }))).toBeCloseTo(29.2, 1);
    expect(downloadPercent(dl({ bytesDone: 10n, bytesTotal: 0n }))).toBe(0);
    expect(downloadPercent(dl({ bytesDone: 20n, bytesTotal: 10n }))).toBe(100);

    expect(formatMB(5_200_000n, "id")).toBe("5,2 MB");
    expect(formatMB(17_800_000n, "en")).toBe("17.8 MB");
    expect(formatMB(0n, "id")).toBe("0,0 MB");
  });

  it("says why a download failed, in both languages @UPD-27", () => {
    expect(downloadFailureKey(UpdateDownloadFailure.OFFLINE)).toBe("failOffline");
    expect(downloadFailureKey(UpdateDownloadFailure.STALLED)).toBe("failStalled");
    expect(downloadFailureKey(UpdateDownloadFailure.CHECKSUM)).toBe("failChecksum");
    expect(downloadFailureKey(UpdateDownloadFailure.DISK)).toBe("failDisk");
    expect(downloadFailureKey(UpdateDownloadFailure.SERVER)).toBe("failServer");
    expect(downloadFailureKey(UpdateDownloadFailure.UNSPECIFIED)).toBe("failServer");
    for (const texts of [idTexts, enTexts] as unknown as Record<string, Record<string, string>>[]) {
      for (const key of ["failOffline", "failStalled", "failChecksum", "failDisk", "failServer", "retry", "downloading", "verifying", "retrying"]) {
        expect(texts.up[key], key).toBeTruthy();
      }
    }
    expect((idTexts as { up: Record<string, string> }).up.failStalled).toBe("Unduhan berhenti: tidak ada data masuk selama 1 menit. Coba lagi.");
  });
});
