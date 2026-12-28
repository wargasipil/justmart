import { countChanges } from "@wargasipil/san-ui-kit";

import { BackupKind, RestoreStep } from "@gen/backup_iface/v1/backup_pb";
import {
  UpdateCheckFailure,
  type UpdateDownload,
  UpdateDownloadFailure,
  UpdateDownloadState,
} from "@gen/settings_iface/v1/settings_pb";

// Pengaturan's page-level form: what the dark unsaved bar counts and Simpan
// stores at once (General, the receipt and the print target, the remote
// access token). Units, Cabang, backups and updates change at once through
// their own buttons, like the kit example. Plain functions, tested in Node.

export type Paper = "58" | "80";

export interface ShopSettings {
  appTitle: string;
  // Numbers keep the text typed, so a half-typed value shows its error
  // instead of turning into 0.
  lowStock: string;
  refundDays: string;
  requireRx: boolean;
  // Printing: the receipt (all print modes) and the default print target.
  paper: Paper;
  header: string;
  footer: string;
  // The receipt logo (card CF1): what is on show (the saved one, a newly
  // picked file not yet saved, or none) and "Cetak logo di struk".
  logo: LogoDraft | null;
  logoOn: boolean;
  connector: string;
  printer: string;
  // Remote access: a NEW token to store; "" = keep the saved one.
  tunnelToken: string;
  // Cadangan > Jadwal: the daily automatic backup.
  backupAuto: boolean;
  backupTime: string; // "HH:MM", shop-local
  backupKeep: string; // days, as typed
}

// The server's limit (common.MaxBackupKeepDays).
export const MAX_BACKUP_KEEP = 365;

export interface ServerSchedule {
  enabled: boolean;
  time: string;
  keepDays: number;
}

// The schedule San accepted as the default (what a shop that never saved one runs).
export const DEFAULT_SCHEDULE: ServerSchedule = { enabled: true, time: "02:00", keepDays: 30 };

// The server's limits (settings.MaxAppTitleLen, the old General form).
export const MAX_TITLE = 60;
export const MAX_LOW_STOCK = 999_999;
export const MAX_REFUND_DAYS = 3650;

export interface ServerSettings {
  lowStockThreshold: number;
  appTitle: string;
  refundWindowDays: number;
  requirePrescription: boolean;
}

export interface ServerReceipt {
  header: string;
  footer: string;
  width: number;
  logoEnabled?: boolean; // absent (an older server) = on
}

// The receipt logo as the server stores it: a 1-bit image per paper width,
// sent as a black-and-white PNG (exactly what prints).
export interface LogoImage {
  width: number; // printer dots = PNG pixels
  height: number;
  src: string; // data: URL of the PNG
}

export interface LogoDraft {
  // key tells logos apart for the unsaved bar: "saved:<unix>" for the stored
  // one, "new:<n>" for a file picked and not yet saved.
  key: string;
  p58: LogoImage;
  p80: LogoImage;
  // The picked file's bytes, sent on Simpan; none for the saved logo.
  upload?: Uint8Array;
}

export interface ServerLogoImage {
  width: number;
  height: number;
  png: Uint8Array;
}

export interface ServerLogo {
  paper58?: ServerLogoImage;
  paper80?: ServerLogoImage;
  updatedAt: bigint | number;
}

// The upload limit the server enforces (printer.MaxLogoUploadBytes), shown
// next to the upload button; the server's own answer wins when known.
export const MAX_LOGO_BYTES = 2 * 1024 * 1024;

// pngDataUrl turns PNG bytes into an <img> source.
export function pngDataUrl(png: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < png.length; i += 0x8000) bin += String.fromCharCode(...png.subarray(i, i + 0x8000));
  return `data:image/png;base64,${btoa(bin)}`;
}

const logoImage = (i: ServerLogoImage): LogoImage => ({ width: i.width, height: i.height, src: pngDataUrl(i.png) });

// logoFromServer builds a LogoDraft from the server's logo (null = none).
// key "saved:<unix>" for a stored logo; pass key for a dry-run preview.
export function logoFromServer(logo: ServerLogo | undefined, key?: string, upload?: Uint8Array): LogoDraft | null {
  if (!logo?.paper58 || !logo.paper80) return null;
  return { key: key ?? `saved:${String(logo.updatedAt)}`, p58: logoImage(logo.paper58), p80: logoImage(logo.paper80), ...(upload ? { upload } : {}) };
}

// logoWrite is what Simpan does with the logo: upload the picked file,
// delete the stored one, or nothing.
export function logoWrite(s: ShopSettings, saved: ShopSettings): "none" | "upload" | "delete" {
  if (countChanges(s, saved, ["logo"]) === 0) return "none";
  if (!s.logo) return saved.logo ? "delete" : "none";
  return s.logo.upload ? "upload" : "none";
}

// The preview draws the paper at half size: a printer dot is half a CSS
// pixel, so 58 mm paper (384 dots) is 192 px wide and 80 mm (576) 288 px, and
// the logo sits in it exactly as wide as it prints.
export const PREVIEW_SCALE = 0.5;
export function logoPreview(paper: Paper, logo: LogoDraft): { paperPx: number; image: LogoImage; widthPx: number; heightPx: number } {
  const image = paper === "80" ? logo.p80 : logo.p58;
  const dots = paper === "80" ? 576 : 384;
  return { paperPx: dots * PREVIEW_SCALE, image, widthPx: image.width * PREVIEW_SCALE, heightPx: image.height * PREVIEW_SCALE };
}

// checkLogoFile is the first check on a picked file, before it is sent: the
// type the server reads and the size it accepts (the server checks again).
export function checkLogoFile(file: { type: string; size: number }, maxBytes = MAX_LOGO_BYTES): FieldError | undefined {
  if (file.type !== "image/png" && file.type !== "image/jpeg") return { key: "pr.logoErrType" };
  if (file.size > maxBytes) return { key: "pr.logoErrSize", vars: { mb: Math.round(maxBytes / (1024 * 1024)) } };
  return undefined;
}

export interface ServerTarget {
  connectorDeviceId: string;
  printerName: string;
}

// fromServer builds the form from the three reads. The business type is not
// part of it: it is set in config.yaml (business.type), not in Pengaturan.
export function fromServer(
  s: ServerSettings,
  r: ServerReceipt,
  p: ServerTarget,
  b: ServerSchedule = DEFAULT_SCHEDULE,
  logo?: ServerLogo,
): ShopSettings {
  return {
    appTitle: s.appTitle,
    lowStock: String(s.lowStockThreshold),
    refundDays: String(s.refundWindowDays),
    requireRx: s.requirePrescription,
    paper: r.width === 48 ? "80" : "58",
    header: r.header,
    footer: r.footer,
    logo: logoFromServer(logo),
    logoOn: r.logoEnabled ?? true,
    connector: p.connectorDeviceId,
    printer: p.printerName,
    tunnelToken: "",
    backupAuto: b.enabled,
    backupTime: b.time,
    backupKeep: String(b.keepDays),
  };
}

export const paperWidth = (p: Paper) => (p === "80" ? 48 : 32);

export type SettingKey = keyof ShopSettings;
export type FieldError = { key: string; vars?: Record<string, string | number> };
export type SettingErrors = Partial<Record<SettingKey, FieldError>>;

const whole = (s: string) => (/^\d+$/.test(s.trim()) ? Number(s.trim()) : Number.NaN);

// The token shape the server accepts (common.NormalizeTunnelToken): one
// base64url-ish word of 32-4096 characters. The pasted
// `cloudflared service install <token>` line is the likely wrong input.
const TOKEN = /^[A-Za-z0-9_.\-+/=]{32,4096}$/;

// "HH:MM", 24h (common.ParseBackupTime).
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

// checkSettings runs Simpan's checks on the settings that changed, so an old
// odd value never blocks saving something else.
export function checkSettings(s: ShopSettings, saved: ShopSettings): SettingErrors {
  const out: SettingErrors = {};
  const changed = (k: SettingKey) => countChanges(s, saved, [k]) > 0;
  if (changed("appTitle") && s.appTitle.trim().length > MAX_TITLE) {
    out.appTitle = { key: "err.titleLong", vars: { n: MAX_TITLE } };
  }
  if (changed("lowStock")) {
    const n = whole(s.lowStock);
    if (!(n >= 0 && n <= MAX_LOW_STOCK)) out.lowStock = { key: "err.range", vars: { min: 0, max: MAX_LOW_STOCK } };
  }
  if (changed("refundDays")) {
    const n = whole(s.refundDays);
    if (!(n >= 0 && n <= MAX_REFUND_DAYS)) out.refundDays = { key: "err.range", vars: { min: 0, max: MAX_REFUND_DAYS } };
  }
  if (s.tunnelToken.trim() !== "" && !TOKEN.test(s.tunnelToken.trim())) {
    out.tunnelToken = { key: "err.token" };
  }
  if (changed("backupTime") && !TIME.test(s.backupTime.trim())) {
    out.backupTime = { key: "err.time" };
  }
  if (changed("backupKeep")) {
    const n = whole(s.backupKeep);
    if (!(n >= 1 && n <= MAX_BACKUP_KEEP)) out.backupKeep = { key: "err.range", vars: { min: 1, max: MAX_BACKUP_KEEP } };
  }
  return out;
}

export const hasErrors = (e: SettingErrors) => Object.values(e).some(Boolean);

// What Simpan has to send: one flag per server write, so only the parts that
// changed are written (the tunnel write restarts nothing, but it is a
// credential and is not re-sent for nothing).
export function pendingWrites(s: ShopSettings, saved: ShopSettings) {
  const diff = (keys: SettingKey[]) => countChanges(s, saved, keys) > 0;
  return {
    general: diff(["appTitle", "lowStock", "refundDays", "requireRx"]),
    receipt: diff(["paper", "header", "footer", "logoOn"]),
    logo: logoWrite(s, saved),
    target: diff(["connector", "printer"]),
    tunnel: s.tunnelToken.trim() !== "",
    backup: diff(["backupAuto", "backupTime", "backupKeep"]),
  };
}

// scheduleRequest is SetBackupSchedule's request.
export function scheduleRequest(s: ShopSettings) {
  return { schedule: { enabled: s.backupAuto, time: s.backupTime.trim(), keepDays: whole(s.backupKeep) } };
}

// Backups: what kind of backup a row is (Jenis), and who made it.
export function backupKindKey(kind: BackupKind): "auto" | "manual" | "preRestore" | "upload" | "preUpgrade" {
  switch (kind) {
    case BackupKind.PRE_UPGRADE:
      return "preUpgrade";
    case BackupKind.AUTO:
      return "auto";
    case BackupKind.PRE_RESTORE:
      return "preRestore";
    case BackupKind.UPLOAD:
      return "upload";
    default:
      return "manual";
  }
}

// Restore: the shop name the owner has to type (the server compares it
// trimmed and case-insensitively; "" = the built-in brand).
export const DEFAULT_SHOP_NAME = "Justmart";
export function shopNameToType(appTitle: string | undefined): string {
  const name = (appTitle ?? "").trim();
  return name === "" ? DEFAULT_SHOP_NAME : name;
}

// The restore's steps in order, for the progress list (WAITING..SIGNING_OUT),
// and how far along a reported step is (0 = not started).
export const restoreSteps = [
  RestoreStep.WAITING,
  RestoreStep.SAFETY_BACKUP,
  RestoreStep.RESTORING,
  RestoreStep.MIGRATING,
  RestoreStep.SIGNING_OUT,
] as const;
export function stepState(current: RestoreStep, step: RestoreStep, done: boolean): "done" | "active" | "todo" {
  if (done) return "done";
  const at = restoreSteps.indexOf(current as (typeof restoreSteps)[number]);
  const me = restoreSteps.indexOf(step as (typeof restoreSteps)[number]);
  if (at < 0) return me === 0 ? "active" : "todo";
  return me < at ? "done" : me === at ? "active" : "todo";
}

// The suggested file name and content type of a downloaded backup.
export function downloadType(fileName: string): string {
  return fileName.endsWith(".sqlite") ? "application/vnd.sqlite3" : "application/gzip";
}

// generalRequest is UpdateSettings' request: numbers parsed, the title
// trimmed ("" = the built-in brand), the switch always sent. No business type:
// UNSPECIFIED keeps the one config.yaml sets.
export function generalRequest(s: ShopSettings) {
  return {
    lowStockThreshold: whole(s.lowStock),
    appTitle: s.appTitle.trim(),
    refundWindowDays: whole(s.refundDays),
    requirePrescription: s.requireRx,
  };
}

// The sections in menu order (groups Toko, Perangkat, Sistem), as accepted in
// design D10 (set_1.png).
// "till" = Kasir & laci (Buka / Tutup kasir, card R4).
export const sectionIds = ["general", "branches", "units", "printing", "till", "phone", "backups", "remote", "updates"] as const;
export type SectionId = (typeof sectionIds)[number];

export const sectionGroups: readonly { group: "shop" | "devices" | "system"; ids: readonly SectionId[] }[] = [
  { group: "shop", ids: ["general", "branches", "units"] },
  { group: "devices", ids: ["printing", "till", "phone"] },
  { group: "system", ids: ["backups", "remote", "updates"] },
];

// readSection reads ?section=; the old frontend's tab paths map here too
// (/settings/tunnel is Akses jarak jauh). Unknown = null (phones show the
// list, desktop the first section).
export function readSection(value: string | null | undefined): SectionId | null {
  if (value === "tunnel") return "remote";
  return sectionIds.find((s) => s === value) ?? null;
}

// Units: a new base needs a name; a derivative a name and a factor above 1
// (the server's rule, unit.factor_too_small). Errors are text keys.
export function checkBase(name: string): string | undefined {
  return name.trim() === "" ? "err.unitName" : undefined;
}

export function checkDerivative(name: string, factor: string): { name?: string; factor?: string } {
  const out: { name?: string; factor?: string } = {};
  if (name.trim() === "") out.name = "err.unitName";
  const f = whole(factor);
  if (!(f > 1)) out.factor = "err.factor";
  return out;
}

// Backups: a readable size, and the newest backup for the phone summary.
export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "–";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v >= 100 || i === 0 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`;
}

// lastBackup describes the newest backup against now: today (with the time),
// another day, or none.
export function lastBackup(createdAt: readonly number[], now: Date): { kind: "never" } | { kind: "today" | "day"; at: Date } {
  if (createdAt.length === 0) return { kind: "never" };
  const at = new Date(Math.max(...createdAt) * 1000);
  const same = at.getFullYear() === now.getFullYear() && at.getMonth() === now.getMonth() && at.getDate() === now.getDate();
  return { kind: same ? "today" : "day", at };
}

// updateFailureKey picks Pembaruan's message for a failed check by the reason
// the server gives (v2.0.1, card P4): only a check that got no answer blames
// the internet; a GitHub refusal says the server is busy; anything else says
// the update server has a problem.
export function updateFailureKey(failure: UpdateCheckFailure): "checkFailed" | "checkBusy" | "checkBroken" {
  switch (failure) {
    case UpdateCheckFailure.OFFLINE:
      return "checkFailed";
    case UpdateCheckFailure.RATE_LIMITED:
      return "checkBusy";
    default:
      return "checkBroken";
  }
}

// The background update download (v2.0.2, card P5). Perbarui sekarang starts
// it on the server and returns at once; Pembaruan polls CheckUpdate.download
// once a second while it runs (DOWNLOAD_POLL_MS), the bell never does.
export const DOWNLOAD_POLL_MS = 1000;

// downloadRunning: bytes are coming in or the file is being checked.
export function downloadRunning(d: UpdateDownload | undefined): boolean {
  return d?.state === UpdateDownloadState.DOWNLOADING || d?.state === UpdateDownloadState.VERIFYING;
}

// downloadPercent: 0..100 of the zip received (0 while the size is unknown).
export function downloadPercent(d: UpdateDownload | undefined): number {
  if (!d || d.bytesTotal <= 0n) return 0;
  const pct = Number((d.bytesDone * 1000n) / d.bytesTotal) / 10;
  return Math.max(0, Math.min(100, pct));
}

// formatMB: "5,2 MB" (id) / "5.2 MB" (en), one decimal, 1 MB = 1,000,000 bytes.
export function formatMB(bytes: bigint, locale: string): string {
  const mb = Number(bytes) / 1_000_000;
  return `${new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(mb)} MB`;
}

// downloadFailureKey picks Pembaruan's message for a failed download: the
// internet, a stall, a corrupt file, the disk, or the server.
export function downloadFailureKey(
  f: UpdateDownloadFailure,
): "failOffline" | "failStalled" | "failChecksum" | "failDisk" | "failServer" {
  switch (f) {
    case UpdateDownloadFailure.OFFLINE:
      return "failOffline";
    case UpdateDownloadFailure.STALLED:
      return "failStalled";
    case UpdateDownloadFailure.CHECKSUM:
      return "failChecksum";
    case UpdateDownloadFailure.DISK:
      return "failDisk";
    default:
      return "failServer";
  }
}

// How long the owner's update query is kept before asking the server again.
// The bell asks on every page; the server caches GitHub's answer too, so
// neither a page change nor coming back to the window asks again.
export const UPDATE_QUERY = { staleTime: 30 * 60_000, refetchOnWindowFocus: false } as const;
