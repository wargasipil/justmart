import type { GetPhoneAppConnectResponse, GetPhoneAppUpdateResponse, PhoneLanAddress } from "@gen/settings_iface/v1/settings_pb";

import { qrSvgMarkup } from "../../lib/qr";

// Pengaturan ▸ Aplikasi HP (card JMF-QR): which LAN address is chosen and
// what the QR then carries. The server builds every payload
// (docs/mobile-app.md); the screen only picks one. Plain functions, tested in
// Node (phoneApp.test.ts decodes the QR back).

type PhoneConnect = Pick<GetPhoneAppConnectResponse, "lanAddresses" | "payload">;

// chosenLan is the address the owner picked, else the server's first
// (preferred) one; undefined when the server offers none.
export function chosenLan(info: PhoneConnect, ip: string): PhoneLanAddress | undefined {
  return info.lanAddresses.find((a) => a.ip === ip) ?? info.lanAddresses[0];
}

// phonePayload is the QR text for the chosen address ("" = no QR).
export function phonePayload(info: PhoneConnect, ip: string): string {
  return chosenLan(info, ip)?.payload ?? info.payload;
}

// phoneQrMarkup draws the payload as an SVG QR (black on white, 4-module quiet
// zone, the size scanners need), "" without a payload.
export function phoneQrMarkup(payload: string): string {
  return qrSvgMarkup(payload, { module: 4, margin: 4 });
}

// ---- The app's download link (card JMF17) ----

type PhoneUpdate = Pick<GetPhoneAppUpdateResponse, "downloadUrl" | "downloadOnServer">;
type PhoneBase = Pick<GetPhoneAppConnectResponse, "lanAddresses" | "remoteUrl" | "payload">;

// phoneDownloadBase is the address a phone opens this server's own APK copy
// on: the chosen LAN address (shop Wi-Fi), else the remote address, else the
// address this page is open on.
export function phoneDownloadBase(info: PhoneBase | undefined, ip: string, origin: string): string {
  return (info && (chosenLan(info, ip)?.url || info.remoteUrl)) || origin;
}

// phoneDownloadLink is the absolute link to hand out ("" = nothing to
// download): the server's copy (a path on this server) joined to base, a
// GitHub link as it is.
export function phoneDownloadLink(u: PhoneUpdate | undefined, base: string): string {
  if (!u?.downloadUrl) return "";
  if (!u.downloadOnServer || /^https?:\/\//i.test(u.downloadUrl)) return u.downloadUrl;
  return base.replace(/\/+$/, "") + u.downloadUrl;
}
