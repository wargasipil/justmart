import { test } from "@playwright/test";

import { BEAT, card, click, hush, openBackstage, opening, openStage, paste, rpc, say, spotlight, unspotlight, videoDest } from "./_recorder";

// Recorder for faq/videos/how-do-i-add-a-cloudflare-tunnel-token/
//
// "Bagaimana cara mengisi token tunnel Cloudflare?"
//
// Pengaturan > Akses jarak jauh, paste the token ONLY, Simpan, restart. The take
// shows the boundary first, because it is the mistake people make: Cloudflare
// hands out a whole command line, and pasting all of it is refused with the
// reason on the field. Then the token alone is saved, and the page itself says
// the tunnel starts only after Justmart restarts.
//
// The shop (`justdev faq-shop`) has no token in its config and no tunnel env
// var, so the panel opens as on a fresh shop PC ("mati"). The token typed here
// is fake and the shop never restarts, so no tunnel can open.
//
// Not a test. Run with `make faq-video q=how-do-i-add-a-cloudflare-tunnel-token`.

const SLUG = "how-do-i-add-a-cloudflare-tunnel-token";
// Fake, decodes to {"a":"contoh-token-palsu","t":"1234"}.
const TOKEN = "eyJhIjoiY29udG9oLXRva2VuLXBhbHN1IiwidCI6IjEyMzQifQ";

test("record: cara mengisi token tunnel Cloudflare", async ({ browser }, testInfo) => {
  const backstage = await openBackstage(browser);
  // A reused shop may hold a token from an earlier take: start from none.
  await rpc(backstage.page, "settings_iface.v1.SettingsService/SetTunnelSettings", { token: "" });
  await backstage.context.close();

  const stage = await openStage(browser, backstage.storageState);
  const page = stage.page;
  const field = page.locator("#set-token");
  const remoteCard = page.locator("#set-token").locator("xpath=ancestor::*[.//*[text()='Akses jarak jauh']][1]");

  // ---- Opening ----------------------------------------------------------------
  await opening(
    page,
    "/settings?section=remote",
    "Bagaimana cara mengisi token tunnel Cloudflare?",
    "Tempel tokennya saja di Pengaturan, simpan, lalu jalankan ulang Justmart.",
    field,
  );

  // ---- 1. Where -----------------------------------------------------------------
  await spotlight(page, page.getByTestId("settings-menu-remote"), 4);
  await say(page, "Tempatnya di <b>Pengaturan ▸ Akses jarak jauh</b>. Pengaturan hanya bisa dibuka <b>Pemilik</b>.", BEAT.dwell);
  await unspotlight(page);
  await spotlight(page, remoteCard, 6);
  await say(page, "Tunnel membuat toko bisa dibuka <b>dari luar</b>: dari rumah atau dari HP, tanpa IP publik dan tanpa setting router.", BEAT.dwell);
  await say(page, "Statusnya sekarang <b>mati</b>: belum ada token.", BEAT.read);
  await unspotlight(page);
  await hush(page);

  // ---- 2. The boundary: the whole command is refused ----------------------------
  await say(page, "Dari Cloudflare (bagian <b>Install connector</b>) Anda mendapat <b>satu baris perintah</b>, bukan token polos.", BEAT.dwell);
  await paste(page, field, `cloudflared.exe service install ${TOKEN}`);
  await say(page, "Kalau seluruh barisnya ditempel lalu disimpan...", BEAT.short);
  await click(page, page.getByTestId("settings-save"));
  const fieldError = page.getByText(/Isi tokennya saja/).filter({ visible: true }).first();
  await fieldError.waitFor();
  await page.waitForTimeout(400);
  stage.mark("rejected");
  await spotlight(page, field.locator("xpath=ancestor::*[.//*[contains(text(),'Isi tokennya saja')]][1]"), 6);
  await say(page, "...ditolak, dengan alasannya: <b>isi tokennya saja</b>, tanpa spasi. Perintahnya tidak ikut.", BEAT.dwell);
  await say(page, "Justmart sengaja tidak menebak bagian mana yang token. Tidak ada yang tersimpan.", BEAT.dwell);
  await unspotlight(page);
  await hush(page);

  // ---- 3. The token alone --------------------------------------------------------
  await say(page, "Yang diisi hanya <b>bagian panjang setelah kata install</b>.", BEAT.read);
  await paste(page, field, TOKEN);
  await hush(page);
  await click(page, page.getByTestId("settings-save"));
  const restart = page.getByText(/Jalankan ulang Justmart supaya perubahan berlaku/).filter({ visible: true }).first();
  await restart.waitFor();
  await page.waitForTimeout(BEAT.short);
  stage.mark("saved");
  stage.mark("poster");
  await spotlight(page, remoteCard, 6);
  await say(page, "Tersimpan. Tokennya <b>tidak ditampilkan utuh lagi</b>: hanya potongannya, cukup untuk memastikan token yang benar.", BEAT.dwell);
  await unspotlight(page);
  await spotlight(page, restart, 6);
  await say(page, "Tunnel <b>belum menyala</b>: token dibaca waktu Justmart mulai. <b>Jalankan ulang Justmart</b>, dan pada jalan pertama ia mengunduh cloudflared (butuh internet).", BEAT.dwell + 800);
  await unspotlight(page);
  await hush(page);

  // ---- 4. Switching it off again --------------------------------------------------
  const clear = page.getByRole("button", { name: "Hapus token" });
  await spotlight(page, clear, 6);
  await say(page, "Untuk mematikannya lagi: <b>Hapus token</b>, lalu jalankan ulang. Mengganti token = tempel token baru.", BEAT.dwell);
  await unspotlight(page);
  await hush(page);

  // ---- Closing -----------------------------------------------------------------
  await card(
    page,
    "Token saja, Simpan, lalu jalankan ulang Justmart.",
    "Alamatnya publik, login tetap wajib: pastikan password Pemilik kuat. Di dalam toko, kasir tetap memakai jaringan lokal.",
    BEAT.card + 1200,
  );

  const written = await stage.save(videoDest(testInfo, SLUG));
  console.log(`\n  tutorial written to ${written}\n`);
});
