import { describe, expect, it } from "vitest";

import { BackupKind, RestoreStep } from "@gen/backup_iface/v1/backup_pb";
import { BussinessType } from "@gen/settings_iface/v1/settings_pb";

import { tunnelStatus } from "./parts/RemoteSection";
import {
  checkDerivative,
  checkSettings,
  fromServer,
  generalRequest,
  lastBackup,
  pendingWrites,
  readSection,
  backupKindKey,
  scheduleRequest,
  shopNameToType,
  stepState,
  type ShopSettings,
} from "./model";

const server = {
  lowStockThreshold: 10,
  appTitle: "Apotek Sehat",
  businessType: BussinessType.UNSPECIFIED,
  refundWindowDays: 7,
  requirePrescription: true,
};
const receipt = { header: "APOTEK SEHAT", footer: "", width: 48 };
const target = { connectorDeviceId: "", printerName: "" };
const saved: ShopSettings = fromServer(server, receipt, target);

describe("settings form", () => {
  it("loads the server's settings; a never-set mode shows as retail, 48 chars as 80 mm @SET-4", () => {
    expect(saved).toMatchObject({ appTitle: "Apotek Sehat", kind: "retail", lowStock: "10", refundDays: "7", requireRx: true, paper: "80", tunnelToken: "" });
    expect(fromServer({ ...server, businessType: BussinessType.PHARMACY_SHOP }, { ...receipt, width: 32 }, target)).toMatchObject({
      kind: "pharmacy",
      paper: "58",
    });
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
    expect(pendingWrites(saved, saved)).toEqual({ general: false, receipt: false, target: false, tunnel: false, backup: false });
    expect(pendingWrites({ ...saved, requireRx: false }, saved)).toEqual({ general: true, receipt: false, target: false, tunnel: false, backup: false });
    expect(pendingWrites({ ...saved, footer: "x", printer: "EPSON" }, saved)).toEqual({ general: false, receipt: true, target: true, tunnel: false, backup: false });
    expect(pendingWrites({ ...saved, tunnelToken: " tok " }, saved).tunnel).toBe(true);
    expect(generalRequest({ ...saved, appTitle: "  Toko  ", kind: "pharmacy", lowStock: " 5 ", requireRx: false })).toEqual({
      lowStockThreshold: 5,
      appTitle: "Toko",
      businessType: BussinessType.PHARMACY_SHOP,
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
});
