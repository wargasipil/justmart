import { test } from "@playwright/test";

import { BEAT, card, click, hush, openBackstage, opening, openStage, rpc, say, spotlight, type, unspotlight, videoDest } from "./_recorder";

// Recorder for faq/videos/can-an-order-be-cancelled/
//
// "Pesanan yang sudah selesai, bisa dibatalkan?"
//
// Yes: Refund, in the order's "..." menu, within the refund window (7 days by
// default), Pemilik or Admin only, once. What the take shows rather than claims:
//   1. the stock comes back: the product's own Stok siap tile before and after;
//   2. the order is NOT deleted: it stays, marked Dikembalikan, with its reason;
//   3. the restock switch is a real choice: a second order is refunded with it
//      off, and the order says "Kembali ke stok: Tidak";
//   4. the boundary: an order older than the window shows why there is no
//      Refund ("Refund hanya dalam 7 hari setelah transaksi").
// The role limit is stated, not filmed (an absent button looks the same as
// any other absence); question.md carries it.
//
// Not a test. Run with `make faq-video q=can-an-order-be-cancelled`.

const SLUG = "can-an-order-be-cancelled";

type Product = { id: string; name: string; sku: string };

test("record: pesanan yang sudah selesai, bisa dibatalkan", async ({ browser }, testInfo) => {
  const backstage = await openBackstage(browser);
  const bp = backstage.page;

  // ---- Seed, off camera -----------------------------------------------------
  const list = await rpc(bp, "inventory_iface.v1.ProductService/ListProducts", { limit: 100 });
  const bySku = (sku: string): Product => {
    const p = list.products.find((x: { sku: string }) => x.sku === sku);
    if (!p) throw new Error(`the demo shop has no ${sku}`);
    return p;
  };
  const kopi = bySku("KP-001");
  const minyak = bySku("MG-001");
  const sell = async (p: Product, qty: number, paid: number) => {
    const started = await rpc(bp, "pos_iface.v1.SaleService/StartSale", {});
    const saleId = started.sale.id as string;
    await rpc(bp, "pos_iface.v1.SaleService/AddItem", { saleId, productId: p.id, qty });
    const done = await rpc(bp, "pos_iface.v1.SaleService/CompleteSale", { saleId, paymentSource: "PAYMENT_SOURCE_CASH", paidAmount: String(paid) });
    return { id: saleId, saleNo: done.sale.saleNo as string };
  };
  const orderA = await sell(kopi, 3, 50000);
  const orderB = await sell(minyak, 1, 50000);
  // An order from the seed's history, well past the 7-day window.
  const old = await rpc(bp, "pos_iface.v1.SaleService/ListSales", { limit: 1, offset: 60, status: "SALE_STATUS_COMPLETED" });
  const oldId = old.sales[0].id as string;
  await backstage.context.close();

  const stage = await openStage(browser, backstage.storageState);
  const page = stage.page;
  const app = page.locator("#root");
  // The first summary tile of the product page is Stok siap.
  const readyTile = page.getByTestId("summary-tiles").locator(":scope > *").first();
  const readyNumber = async () => (await readyTile.innerText()).match(/Stok siap\s+([\d.]+)/)?.[1] ?? "?";

  // ---- Opening --------------------------------------------------------------
  await opening(
    page,
    `/products/${kopi.id}`,
    "Pesanan yang sudah selesai, bisa dibatalkan?",
    "Bisa: lewat Refund, paling lama 7 hari setelah transaksi.",
    page.getByText("Stok siap", { exact: true }),
  );

  // ---- 1. The stock before --------------------------------------------------
  const before = await readyNumber();
  await say(page, `Contohnya <b>${kopi.name}</b>: 3 pack baru saja terjual di Kasir.`, BEAT.read);
  await spotlight(page, readyTile, 6);
  await say(page, `Stok siapnya sekarang <b>${before} pack</b>. Ingat angka ini.`, BEAT.dwell);
  await unspotlight(page);
  await hush(page);

  // ---- 2. Finding the order -------------------------------------------------
  await page.goto("/orders");
  const search = page.getByPlaceholder(/Cari no/i).first();
  await search.waitFor();
  await say(page, "Pesanannya ada di <b>Riwayat pesanan</b>. Cari nomornya.", BEAT.short);
  await type(page, search, orderA.saleNo);
  const row = app.getByText(orderA.saleNo, { exact: true }).filter({ visible: true }).first();
  await row.waitFor();
  await hush(page);
  await click(page, row);

  // ---- 3. Where Refund is ---------------------------------------------------
  const more = page.getByTestId("detail-more");
  await more.waitFor();
  await say(page, "Statusnya <b>Selesai</b>: transaksinya sudah jadi penjualan.", BEAT.read);
  await spotlight(page, app.getByText("Selesai", { exact: true }).filter({ visible: true }).first(), 6);
  await page.waitForTimeout(BEAT.short);
  await unspotlight(page);
  await say(page, "Membatalkannya lewat <b>Refund</b>, di menu <b>⋯</b> (aksi lain).", BEAT.short);
  await click(page, more);
  const refundItem = page.getByTestId("detail-more-refund");
  await refundItem.waitFor();
  await spotlight(page, refundItem, 4);
  await say(page, "Hanya <b>Pemilik</b> dan <b>Admin</b> yang melihatnya, dan hanya sampai <b>7 hari</b> setelah transaksi.", BEAT.dwell);
  await unspotlight(page);
  await hush(page);
  await click(page, refundItem);

  // ---- 4. The dialog --------------------------------------------------------
  const dialog = page.getByTestId("refund-dialog");
  await dialog.waitFor();
  await say(page, "Refund selalu <b>satu pesanan penuh</b>, tidak bisa sebagian.", BEAT.dwell);
  await say(page, "<b>Alasan</b> wajib diisi, dan ikut tersimpan di pesanannya.", BEAT.short);
  await type(page, page.getByTestId("refund-reason"), "Pelanggan salah beli");
  await hush(page);
  // Thumbnail / poster frame: the dialog filled in, nothing dimmed yet.
  stage.mark("dialog");
  stage.mark("poster");
  const restock = page.getByText("Kembalikan barang ke stok", { exact: true });
  await spotlight(page, restock.locator("xpath=ancestor::label[1]"), 8);
  await say(page, "Keputusan pentingnya: <b>Kembalikan barang ke stok</b>. Nyala berarti barangnya masuk lagi ke rak.", BEAT.dwell);
  await unspotlight(page);
  await hush(page);
  await click(page, page.getByTestId("form-dialog-save"));
  await dialog.waitFor({ state: "hidden" });

  // ---- 5. The order is not deleted -------------------------------------------
  const refundedBadge = app.getByText("Dikembalikan", { exact: true }).filter({ visible: true }).first();
  await refundedBadge.waitFor();
  await page.waitForTimeout(BEAT.short);
  stage.mark("refunded");
  await spotlight(page, refundedBadge, 6);
  await say(page, "Pesanannya <b>tidak dihapus</b>. Nomornya tetap ada, statusnya jadi <b>Dikembalikan</b>.", BEAT.dwell);
  await unspotlight(page);
  const reasonRow = app.getByText("Alasan refund", { exact: true }).filter({ visible: true }).first();
  await spotlight(page, reasonRow.locator("xpath=ancestor::*[.//*[text()='Kembali ke stok']][1]"), 6);
  await say(page, "Alasannya dan nasib barangnya <b>tercatat di pesanan itu sendiri</b>.", BEAT.dwell);
  await unspotlight(page);
  await hush(page);

  // ---- 6. The stock after ---------------------------------------------------
  await page.goto(`/products/${kopi.id}`);
  await readyTile.waitFor();
  await page.waitForTimeout(BEAT.short);
  const after = await readyNumber();
  await spotlight(page, readyTile, 6);
  await say(page, `Dan stoknya benar-benar kembali: <b>${before} jadi ${after}</b>.`, BEAT.dwell);
  await say(page, "Barangnya masuk lagi ke <b>batch asalnya</b>, jadi tanggal kedaluwarsanya tetap benar.", BEAT.dwell);
  await unspotlight(page);
  await hush(page);

  // ---- 7. When the goods do NOT come back -----------------------------------
  await page.goto(`/orders/${orderB.id}`);
  await page.getByTestId("detail-more").waitFor();
  await say(page, `Pesanan kedua: <b>${minyak.name}</b>, kemasannya bocor. Uangnya kembali, barangnya tidak.`, BEAT.dwell);
  await click(page, page.getByTestId("detail-more"));
  await click(page, page.getByTestId("detail-more-refund"));
  await page.getByTestId("refund-dialog").waitFor();
  await type(page, page.getByTestId("refund-reason"), "Kemasan bocor, barang dibuang");
  await say(page, "Untuk kasus ini, <b>matikan</b> sakelarnya.", BEAT.short);
  await click(page, page.getByText("Kembalikan barang ke stok", { exact: true }));
  // Sync point, not an assertion: the take must not narrate a money-only refund
  // over one that quietly restocked.
  await page.waitForFunction(() => {
    const el = document.querySelector<HTMLInputElement>('[data-testid="refund-dialog"] input[type="checkbox"]');
    return el != null && !el.checked;
  });
  await page.waitForTimeout(BEAT.short);
  await hush(page);
  await click(page, page.getByTestId("form-dialog-save"));
  await page.getByTestId("refund-dialog").waitFor({ state: "hidden" });
  const restockedRow = app.getByText("Kembali ke stok", { exact: true }).filter({ visible: true }).first();
  await restockedRow.waitFor();
  await page.waitForTimeout(BEAT.short);
  await spotlight(page, restockedRow.locator("xpath=.."), 6);
  await say(page, "Statusnya tetap <b>Dikembalikan</b>, tapi stoknya tidak disentuh: <b>Kembali ke stok: Tidak</b>.", BEAT.dwell);
  await unspotlight(page);
  await hush(page);

  // ---- 8. The boundary: past the window --------------------------------------
  await page.goto(`/orders/${oldId}`);
  const windowNote = app.getByText(/Refund hanya dalam \d+ hari/).filter({ visible: true }).first();
  await windowNote.waitFor();
  await page.waitForTimeout(BEAT.short);
  await say(page, "Pesanan ini dari <b>lebih dari seminggu lalu</b>. Menu Refund-nya tidak ada.", BEAT.read);
  // Ring the whole notice (its tinted box), not just the line of text.
  await spotlight(page, windowNote.locator("xpath=ancestor::*[contains(@class,'chakra-alert__root')][1]"), 4);
  stage.mark("boundary");
  await say(page, "Aplikasinya memberi tahu alasannya. Batasnya bisa diubah Pemilik di <b>Pengaturan ▸ Umum</b>.", BEAT.dwell);
  await unspotlight(page);
  await hush(page);

  // ---- 9. Where they live afterwards -----------------------------------------
  await page.goto("/orders");
  const refundedChip = page.getByTestId("quick-refunded");
  await refundedChip.waitFor();
  await click(page, refundedChip);
  await app.getByText(orderA.saleNo, { exact: true }).filter({ visible: true }).first().waitFor();
  await say(page, "Semua pesanan yang di-refund bisa dicari di <b>Dikembalikan</b>, nomornya tetap utuh.", BEAT.dwell);
  await hush(page);

  // ---- Closing ----------------------------------------------------------------
  await card(page, "Refund = batalkan pesanan yang sudah selesai.", "Paling lama 7 hari, hanya Pemilik dan Admin, dan sekali per pesanan.", BEAT.card + 800);

  const written = await stage.save(videoDest(testInfo, SLUG));
  console.log(`\n  tutorial written to ${written}\n`);
});
