import { test } from "@playwright/test";

import { BEAT, card, click, hush, openBackstage, opening, openStage, rpc, say, spotlight, type, unspotlight, videoDest } from "./_recorder";

// Recorder for faq/videos/how-do-i-print-a-product-barcode-label/
//
// "Bagaimana cara mencetak label barcode produk?"
//
// Open the product, Cetak barcode. The barcode IS the SKU, so a printed label
// always scans at the Kasir. The take shows: the label preview (name, code,
// price of the chosen unit), printing on the shop's receipt printer (the
// faq-shop's printer is a sink on 127.0.0.1 that takes the bytes, so the app's
// real "N label dikirim ke printer" appears), Kertas A4 and QR, many products at
// once from the list, and the boundary: a SKU too long for 58 mm receipt paper
// is refused with the reason, before a label that cannot scan is printed.
//
// Not a test. Run with `make faq-video q=how-do-i-print-a-product-barcode-label`.

const SLUG = "how-do-i-print-a-product-barcode-label";

test("record: cara mencetak label barcode produk", async ({ browser }, testInfo) => {
  const backstage = await openBackstage(browser);
  const bp = backstage.page;
  const list = await rpc(bp, "inventory_iface.v1.ProductService/ListProducts", { limit: 100 });
  const kopi = list.products.find((x: { sku: string }) => x.sku === "KP-001");
  if (!kopi) throw new Error("the demo shop has no KP-001");
  // A product whose SKU is too long for a barcode on 58 mm paper (the shop's
  // printer is 32 characters wide). Made once; a reused shop keeps it.
  const longSku = "KOPI-KAPALAPI-MIX-25G";
  let long = list.products.find((x: { sku: string }) => x.sku === longSku);
  if (!long) {
    long = (await rpc(bp, "inventory_iface.v1.ProductService/CreateProduct", { sku: longSku, name: "Kopi Kapal Api Mix 25 g", unit: "sachet", unitPrice: "2000" })).product;
  }
  // The stage is a fresh browser context: label prefs start at the defaults
  // (receipt printer, barcode).
  await backstage.context.close();

  const stage = await openStage(browser, backstage.storageState);
  const page = stage.page;
  const app = page.locator("#root");
  const dialog = page.getByRole("dialog").filter({ hasText: "Cetak label barcode" });

  // ---- Opening ------------------------------------------------------------------
  await opening(
    page,
    `/products/${kopi.id}`,
    "Bagaimana cara mencetak label barcode produk?",
    "Buka produknya, klik Cetak barcode. Barcode-nya adalah SKU produk itu.",
    page.getByTestId("detail-action-print"),
  );

  // ---- 1. The SKU is the barcode ------------------------------------------------------
  const sku = app.getByText("KP-001", { exact: false }).filter({ visible: true }).first();
  await spotlight(page, sku, 6);
  await say(page, "Di Justmart, <b>barcode = SKU</b> produk. Kasir mencari barang dengan SKU yang sama, jadi labelnya pasti terbaca.", BEAT.dwell);
  await unspotlight(page);
  await hush(page);
  await click(page, page.getByTestId("detail-action-print"));
  await dialog.waitFor();
  await page.waitForTimeout(BEAT.short);

  // ---- 2. The label -----------------------------------------------------------------
  stage.mark("preview");
  stage.mark("poster");
  await spotlight(page, page.getByTestId("label-preview"), 6);
  await say(page, "Satu label berisi <b>nama</b>, <b>barcode</b> dengan SKU di bawahnya, dan <b>harga jual</b>. Tanpa harga modal.", BEAT.dwell);
  await unspotlight(page);
  await say(page, "<b>Harga yang ditampilkan</b> mengikuti satuan yang dipilih. Untuk dus, harganya harga dus.", BEAT.read);
  await click(page, dialog.getByRole("combobox").first());
  await click(page, page.getByRole("option", { name: /dus/ }).first());
  await page.waitForTimeout(BEAT.short);
  await spotlight(page, page.getByTestId("label-preview"), 6);
  await page.waitForTimeout(BEAT.read);
  await unspotlight(page);
  await say(page, "<b>Jumlah</b>: berapa label yang sama.", BEAT.short);
  const copies = page.getByTestId("label-copies");
  await copies.fill("");
  await type(page, copies, "3");
  await hush(page);

  // ---- 3. Receipt printer -------------------------------------------------------------
  await spotlight(page, page.getByTestId("label-destination"), 6);
  await say(page, "<b>Printer termal</b>: keluar di printer struk toko, printer yang sama dipakai Kasir.", BEAT.dwell);
  await unspotlight(page);
  await hush(page);
  await click(page, page.getByTestId("form-dialog-save"));
  const sent = page.getByText(/label dikirim ke printer/).filter({ visible: true }).first();
  await sent.waitFor();
  stage.mark("printed");
  await say(page, "Terkirim. Mencetak label <b>tidak mengubah data apa pun</b>: aman diulang.", BEAT.dwell);
  await hush(page);

  // ---- 4. A4 sheet and QR -------------------------------------------------------------
  await click(page, page.getByTestId("detail-action-print"));
  await dialog.waitFor();
  await page.waitForTimeout(BEAT.short);
  await click(page, page.getByTestId("label-destination").getByText("Kertas A4"));
  await page.getByTestId("label-sheet-preview").waitFor();
  await page.waitForTimeout(BEAT.short);
  await spotlight(page, page.getByTestId("label-sheet-preview"), 6);
  await say(page, "<b>Kertas A4</b>: banyak label dalam satu halaman, untuk kertas stiker di printer biasa. <b>Cetak</b> membuka dialog cetak komputer.", BEAT.dwell + 400);
  await unspotlight(page);
  await click(page, page.getByTestId("label-mode").getByText("QR", { exact: true }));
  await page.waitForTimeout(BEAT.short);
  await say(page, "<b>QR</b> berisi SKU yang sama, untuk scanner 2D.", BEAT.read);
  await hush(page);
  // Back to the receipt printer + barcode for the next part (and the next take).
  await click(page, page.getByTestId("label-mode").getByText("Barcode", { exact: true }));
  await click(page, page.getByTestId("label-destination").getByText("Printer termal"));
  await click(page, dialog.getByRole("button", { name: "Batal" }));
  await dialog.waitFor({ state: "hidden" });

  // ---- 5. The boundary: a SKU too long for receipt paper ---------------------------------
  await page.goto(`/products/${long.id}`);
  await page.getByTestId("detail-action-print").waitFor();
  await page.waitForTimeout(BEAT.short);
  await say(page, `Produk ini SKU-nya panjang: <b>${longSku}</b>, ${longSku.length} karakter.`, BEAT.read);
  await click(page, page.getByTestId("detail-action-print"));
  await dialog.waitFor();
  await page.waitForTimeout(BEAT.short);
  await hush(page);
  await click(page, page.getByTestId("form-dialog-save"));
  const refused = page.getByText(/terlalu panjang/).filter({ visible: true }).first();
  await refused.waitFor();
  await page.waitForTimeout(400);
  stage.mark("tooLong");
  await spotlight(page, refused.locator("xpath=ancestor::*[@role='status' or @role='alert'][1]"), 6);
  await say(page, "Ditolak, dengan alasannya. Barcode selebar itu <b>terpotong</b> di kertas struk 58 mm dan tidak bisa discan.", BEAT.dwell);
  await say(page, "Kertas 58 mm muat SKU sekitar <b>12 karakter</b>, 80 mm sekitar <b>21</b>. <b>Kertas A4</b> tidak punya batas ini.", BEAT.dwell);
  await unspotlight(page);
  await hush(page);
  await click(page, dialog.getByRole("button", { name: "Batal" }));
  await dialog.waitFor({ state: "hidden" });

  // ---- 6. Many products at once ---------------------------------------------------------
  await page.goto("/products");
  const rows = page.getByTestId("row-checkbox");
  await rows.first().waitFor();
  await say(page, "Banyak produk sekaligus: <b>centang</b> produknya di daftar.", BEAT.short);
  for (let i = 0; i < 3; i++) await click(page, rows.nth(i));
  const bulk = page.getByTestId("label-print-selected").filter({ visible: true }).first();
  await spotlight(page, bulk, 6);
  await say(page, "Lalu <b>Cetak label</b>: jumlah per produk bisa diatur, paling banyak 300 label sekali cetak.", BEAT.dwell);
  await unspotlight(page);
  await hush(page);
  await click(page, bulk);
  await page.getByTestId("bulk-label-dialog").waitFor();
  await page.waitForTimeout(BEAT.read);
  await click(page, page.getByTestId("bulk-label-dialog").getByRole("button", { name: "Batal" }));

  // ---- Closing ------------------------------------------------------------------------------
  await card(page, "Label barcode = SKU produk.", "Semua peran boleh mencetak. Harga di label = harga saat dicetak: kalau harga berubah, cetak ulang.", BEAT.card + 1200);

  const written = await stage.save(videoDest(testInfo, SLUG));
  console.log(`\n  tutorial written to ${written}\n`);
});
