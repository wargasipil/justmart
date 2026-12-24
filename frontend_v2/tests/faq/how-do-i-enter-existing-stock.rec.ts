import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { test } from "@playwright/test";

import { BEAT, card, click, hush, openBackstage, opening, openStage, say, spotlight, type, unspotlight, videoDest } from "./_recorder";

// Recorder for faq/videos/how-do-i-enter-existing-stock/
//
// "Bagaimana memasukkan stok yang sudah ada di toko?"
//
// Batch > Impor stok: one CSV or Excel file of what is on the shelf. No restock
// order, no supplier debt. The take shows the three steps (Pilih file, Periksa,
// Hasil), a row the server refuses (an unknown SKU, per row, the rest still
// goes in), and the boundary people trip on: importing the SAME file again
// skips every row with a batch number but creates the row WITHOUT one again.
//
// The file is written off camera; the file chooser is the OS's, so the take
// hands the file straight to the dialog's input (setInputFiles).
//
// Not a test. Run with `make faq-video q=how-do-i-enter-existing-stock`.

const SLUG = "how-do-i-enter-existing-stock";

test("record: memasukkan stok yang sudah ada di toko", async ({ browser }, testInfo) => {
  const backstage = await openBackstage(browser);
  await backstage.context.close();

  // What the shop owner would have typed in Excel: their shelf today. One SKU
  // has a typo (SP-0002 for SP-002), one line has no batch number.
  const marker = String(Date.now()).slice(-4);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "justmart-faq-stock-"));
  const file = path.join(dir, "stok-awal.csv");
  await fs.writeFile(
    file,
    [
      "sku,jumlah,satuan,modal,no_batch,kedaluwarsa",
      `AQ-001,48,,2800,AQ-${marker}A,2027-12-31`,
      `MI-001,2,dus,2600,MI-${marker}A,2027-06-30`,
      `SP-0002,6,,21000,SP-${marker}A,`,
      "TB-001,24,,3600,,2027-03-31",
      "",
    ].join("\n"),
  );

  const stage = await openStage(browser, backstage.storageState);
  const page = stage.page;
  const dialog = page.getByRole("dialog").filter({ hasText: "Impor stok ke" });
  const pickFile = async () => {
    await say(page, "Pilih file yang sudah diisi: <b>stok-awal.csv</b>.", BEAT.read);
    await dialog.locator('input[type="file"]').setInputFiles(file);
    await page.waitForTimeout(BEAT.short);
    await hush(page);
    await click(page, page.getByTestId("import-next"));
    await page.getByTestId("import-run").waitFor();
    await page.waitForTimeout(BEAT.short);
  };

  try {
    // ---- Opening ---------------------------------------------------------------
    await opening(
      page,
      "/inventory/batches",
      "Bagaimana memasukkan stok yang sudah ada di toko?",
      "Pakai Impor stok: satu file berisi isi rak Anda. Tanpa restok, tanpa utang ke pemasok.",
      page.getByTestId("stock-import"),
    );

    // ---- 1. Where ----------------------------------------------------------------
    // The page opens on "Perlu tindakan" (lots that need a decision): show them all.
    await click(page, page.getByTestId("quick-all"));
    await say(page, "Barang yang sudah di rak tidak dibeli lagi, cukup <b>dicatat</b>. Tempatnya di <b>Inventori ▸ Batch</b>.", BEAT.dwell);
    await spotlight(page, page.getByTestId("warehouse-picker"), 4);
    await say(page, "Stoknya masuk ke <b>gudang yang tampil di sini</b>. Cek dulu kalau toko punya lebih dari satu gudang.", BEAT.dwell);
    await unspotlight(page);
    await hush(page);
    await click(page, page.getByTestId("stock-import"));
    await dialog.waitFor();

    // ---- 2. The file -------------------------------------------------------------
    await page.waitForTimeout(BEAT.short);
    await spotlight(page, dialog.getByText(/Kolom wajib/).first().locator("xpath=.."), 6);
    await say(page, "Kolom wajib cuma <b>sku</b> dan <b>jumlah</b>. SKU harus sama persis dengan SKU produk di katalog.", BEAT.dwell);
    await say(page, "Sisanya boleh kosong: satuan (misal <b>dus</b>), modal per satuan dasar, <b>no_batch</b>, kedaluwarsa.", BEAT.dwell);
    await unspotlight(page);
    await spotlight(page, page.getByTestId("import-template"), 4);
    await say(page, "Belum punya file? <b>Unduh templat</b>, isi di Excel atau Google Sheets.", BEAT.read);
    await unspotlight(page);
    await pickFile();

    // ---- 3. Periksa: nothing saved yet ------------------------------------------------
    stage.mark("check");
    stage.mark("poster");
    await say(page, "<b>Periksa</b>: semua baris dicek dulu oleh server, <b>belum ada yang disimpan</b>.", BEAT.dwell);
    const bad = dialog.getByText(/Tidak ada produk dengan SKU/).first();
    await spotlight(page, bad.locator("xpath=ancestor::tr[1]"), 4);
    await say(page, "Satu SKU salah ketik: baris itu ditolak dengan alasannya. Baris lain tetap bisa masuk.", BEAT.dwell);
    await unspotlight(page);
    await spotlight(page, dialog.locator("tr").filter({ hasText: "MI-001" }).first(), 4);
    await say(page, "<b>2 dus</b> dihitung ke satuan dasar sendiri, sesuai isi dus produk itu.", BEAT.read);
    await unspotlight(page);
    await hush(page);
    await click(page, page.getByTestId("import-run"));

    // ---- 4. Hasil --------------------------------------------------------------------
    await page.getByTestId("import-done").waitFor();
    await page.waitForTimeout(BEAT.short);
    stage.mark("result");
    await say(page, "Selesai: <b>3 batch dibuat</b>, 1 baris dilewati. Satu baris = satu batch + satu mutasi masuk.", BEAT.dwell);
    await hush(page);
    await click(page, page.getByTestId("import-done"));
    await dialog.waitFor({ state: "hidden" });
    await click(page, page.getByTestId("quick-all"));
    await type(page, page.getByPlaceholder(/Cari batch/).first(), marker);
    await page.waitForTimeout(BEAT.short);
    await say(page, "Batchnya langsung ada, <b>tanpa pemasok</b> (ini saldo awal), dan langsung bisa dijual di Kasir.", BEAT.dwell);
    await hush(page);

    // ---- 5. The boundary: the same file again -------------------------------------------
    await say(page, "Bagaimana kalau <b>file yang sama diimpor lagi</b>?", BEAT.read);
    await click(page, page.getByTestId("stock-import"));
    await dialog.waitFor();
    await pickFile();
    stage.mark("again");
    await spotlight(page, dialog.getByText(/sudah ada, dilewati/).first().locator("xpath=ancestor::tr[1]"), 4);
    await say(page, "Baris yang punya <b>nomor batch</b> dikenali: <b>dilewati, tidak dobel</b>.", BEAT.dwell);
    await unspotlight(page);
    await spotlight(page, dialog.locator("tr").filter({ hasText: "TB-001" }).first(), 4);
    await say(page, "Tapi baris <b>tanpa nomor batch</b> dibuat <b>lagi</b>: stoknya jadi dobel. Karena itu, isi <b>no_batch</b>.", BEAT.dwell + 600);
    await unspotlight(page);
    await say(page, "Kali ini kita batalkan saja. Kalau sudah terlanjur dobel, betulkan lewat <b>Stok opname</b>.", BEAT.dwell);
    await hush(page);
    await click(page, dialog.getByRole("button", { name: "Tutup" }));
    await dialog.waitFor({ state: "hidden" });

    // ---- Closing -------------------------------------------------------------------------
    await card(
      page,
      "Impor stok = saldo awal dari satu file.",
      "Isi no_batch supaya impor ulang tidak membuat stok dobel. Hanya Pemilik dan Admin yang bisa mengimpor.",
      BEAT.card + 1200,
    );

    const written = await stage.save(videoDest(testInfo, SLUG));
    console.log(`\n  tutorial written to ${written}\n`);
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});
