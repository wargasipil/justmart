import { create } from "@bufbuild/protobuf";
import { Resvg } from "@resvg/resvg-js";
import jsQR from "jsqr";
import { describe, expect, it } from "vitest";

import { GetPhoneAppConnectResponseSchema, GetPhoneAppUpdateResponseSchema, PhoneLanAddressSchema } from "@gen/settings_iface/v1/settings_pb";

import { chosenLan, phoneDownloadBase, phoneDownloadLink, phonePayload, phoneQrMarkup } from "./phoneApp";

// Pengaturan ▸ Aplikasi HP (card JMF-QR): the QR on screen must read back as
// exactly the payload the server built (docs/mobile-app.md). The SVG the
// section draws is rasterised (resvg) and decoded (jsQR), like a phone camera.

function decode(svg: string): string | null {
  const img = new Resvg(svg, { fitTo: { mode: "width", value: 400 }, background: "#ffffff" }).render();
  const got = jsQR(new Uint8ClampedArray(img.pixels), img.width, img.height);
  return got?.data ?? null;
}

const withRemote =
  "justmart://connect?v=1&name=Apotek%20Sehat&lan=http%3A%2F%2F192.168.1.10%3A8080&remote=https%3A%2F%2Fapotek-sehat.example.com";
const otherLan = "justmart://connect?v=1&name=Apotek%20Sehat&lan=http%3A%2F%2F10.0.0.7%3A8080&remote=https%3A%2F%2Fapotek-sehat.example.com";

const info = create(GetPhoneAppConnectResponseSchema, {
  shopName: "Apotek Sehat",
  lanReachable: true,
  payload: withRemote,
  lanAddresses: [
    create(PhoneLanAddressSchema, { ip: "192.168.1.10", interfaceName: "Wi-Fi", preferred: true, url: "http://192.168.1.10:8080", payload: withRemote }),
    create(PhoneLanAddressSchema, { ip: "10.0.0.7", interfaceName: "Ethernet", url: "http://10.0.0.7:8080", payload: otherLan }),
  ],
});

describe("phone app QR", () => {
  it("draws a QR that decodes to the server's payload, and follows the chosen LAN address @SET-28", () => {
    expect(chosenLan(info, "")?.ip).toBe("192.168.1.10");
    expect(phonePayload(info, "")).toBe(withRemote);
    expect(decode(phoneQrMarkup(phonePayload(info, "")))).toBe(withRemote);

    expect(chosenLan(info, "10.0.0.7")?.url).toBe("http://10.0.0.7:8080");
    expect(decode(phoneQrMarkup(phonePayload(info, "10.0.0.7")))).toBe(otherLan);

    // An address that is gone falls back to the preferred one.
    expect(phonePayload(info, "192.168.9.9")).toBe(withRemote);

    // Loopback listen, remote only: the QR carries the remote address alone.
    const remoteOnly = "justmart://connect?v=1&name=Justmart&remote=https%3A%2F%2Fshop.example.com";
    const lo = create(GetPhoneAppConnectResponseSchema, { lanReachable: false, payload: remoteOnly });
    expect(chosenLan(lo, "")).toBeUndefined();
    expect(decode(phoneQrMarkup(phonePayload(lo, "")))).toBe(remoteOnly);

    // No address at all: no QR.
    expect(phoneQrMarkup(phonePayload(create(GetPhoneAppConnectResponseSchema, {}), ""))).toBe("");
  });
});

// The app's download link (card JMF17): the server's own APK copy is a path on
// this server, handed out on the address phones reach (the chosen LAN address
// first); a GitHub link goes out as it is; the QR reads back as the link.
describe("phone app download link", () => {
  const onServer = create(GetPhoneAppUpdateResponseSchema, { latestVersion: "1.2.0", downloadUrl: "/app/justmart.apk", downloadOnServer: true });
  const github = create(GetPhoneAppUpdateResponseSchema, {
    latestVersion: "1.2.0",
    downloadUrl: "https://github.com/wargasipil/justmart_flutter/releases/download/app-v1.2.0/justmart-1.2.0-arm64.apk",
  });

  it("joins the server's copy to the chosen address and the QR decodes to it @SET-37", () => {
    const base = phoneDownloadBase(info, "", "http://localhost:8080");
    expect(base).toBe("http://192.168.1.10:8080");
    expect(phoneDownloadLink(onServer, base)).toBe("http://192.168.1.10:8080/app/justmart.apk");
    expect(phoneDownloadLink(onServer, phoneDownloadBase(info, "10.0.0.7", ""))).toBe("http://10.0.0.7:8080/app/justmart.apk");
    expect(decode(phoneQrMarkup(phoneDownloadLink(onServer, base)))).toBe("http://192.168.1.10:8080/app/justmart.apk");

    const remoteOnly = create(GetPhoneAppConnectResponseSchema, { remoteUrl: "https://apotek-sehat.example.com", payload: "x" });
    expect(phoneDownloadLink(onServer, phoneDownloadBase(remoteOnly, "", "http://localhost:8080"))).toBe(
      "https://apotek-sehat.example.com/app/justmart.apk",
    );
    expect(phoneDownloadBase(undefined, "", "http://localhost:8080/")).toBe("http://localhost:8080/");
    expect(phoneDownloadLink(onServer, "http://localhost:8080/")).toBe("http://localhost:8080/app/justmart.apk");
  });

  it("hands out a GitHub link as it is, and nothing when there is none @SET-37", () => {
    expect(phoneDownloadLink(github, "http://192.168.1.10:8080")).toBe(github.downloadUrl);
    expect(decode(phoneQrMarkup(phoneDownloadLink(github, "")))).toBe(github.downloadUrl);
    expect(phoneDownloadLink(create(GetPhoneAppUpdateResponseSchema, {}), "http://x")).toBe("");
    expect(phoneDownloadLink(undefined, "http://x")).toBe("");
    expect(phoneQrMarkup("")).toBe("");
  });
});
