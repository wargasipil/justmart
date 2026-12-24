# YouTube

## Judul (pilih satu)

1. **Cara Input Stok Awal ke Aplikasi Kasir (Impor CSV)** (49)
2. **Pindah dari Buku Catatan: Masukkan Stok Lama Sekali Unggah** (59)
3. **Stok Sudah di Rak? Jangan Bikin Restok, Impor Saja** (51)

Pilihan 1 paling aman: yang diketik pemilik toko di pencarian ("cara input stok
awal") ada di depan, tanpa nama merek.

## Deskripsi

```
Barang yang sudah ada di rak tidak perlu dibeli lagi, cukup dicatat. Pakai Impor
stok di halaman Batch: unggah satu file (CSV atau Excel) berisi isi rak Anda
sekarang. Tidak perlu membuat restok, dan tidak menimbulkan utang ke pemasok.

LANGKAHNYA
1. Buka Inventori ▸ Batch, klik Impor stok.
2. Unduh templat, isi di Excel atau Google Sheets, lalu pilih filenya.
3. Periksa: setiap baris diberi status Baru, Dilewati, atau Salah beserta
   alasannya. Belum ada yang tersimpan.
4. Klik Impor. Baris yang salah tidak ikut.
5. Hasil: jumlah Dibuat dan Dilewati.

KOLOMNYA
Wajib: sku dan jumlah. Boleh kosong: satuan (misal dus), modal per satuan dasar,
no_batch, kedaluwarsa (seperti di kemasan: 0327 atau 12/2027), kode_pabrik.
Produknya harus sudah ada di katalog; stok masuk ke gudang yang sedang aktif.

KALAU FILE DIIMPOR DUA KALI
Baris yang punya nomor batch dikenali dan dilewati, jadi stok tidak dobel.
Baris tanpa nomor batch dibuat lagi setiap kali impor. Karena itu, isi no_batch.
Kalau sudah terlanjur dobel, betulkan lewat Stok opname.

SATU BARIS SALAH TIDAK MEMBATALKAN YANG LAIN
SKU yang tidak ada di katalog, satuan yang salah, atau tanggal yang tidak
terbaca hanya menahan baris itu. Unduh baris yang salah, betulkan, impor lagi.

Hanya Pemilik dan Admin yang bisa mengimpor stok. Batch hasil impor tidak punya
pemasok: ini saldo awal, bukan pembelian.

Video ini rekaman aplikasi yang benar-benar berjalan, bukan animasi.
```

## Tag

```
stok awal, cara input stok awal, impor stok, impor csv, impor excel, stok opname,
aplikasi kasir, aplikasi stok barang, aplikasi apotek, manajemen stok toko, saldo
awal stok, input stok barang, nomor batch, kedaluwarsa, stok dobel, justmart
```

## Komentar yang disematkan

```
Ringkasan tertulis + tabel penyebab baris salah ada di FAQ dan di Panduan
aplikasi (Batch ▸ Mengimpor stok awal dari file). Kalau stok sudah terlanjur
dobel karena file diimpor dua kali, betulkan lewat Stok opname: hitung ulang
fisiknya dan biarkan sistem yang menyesuaikan.
```

## Catatan

- **Tanpa `<` dan `>`** di judul, deskripsi, dan tag. YouTube membaca kurung
  sudut sebagai markup dan diam-diam memotong teks di sekitarnya, padahal
  langkah-langkah di sini semuanya berupa jalur menu. Pakai `▸` atau tulis biasa.
- **Tanpa bab/timestamp.** Panjang rekaman berubah tiap kali direkam ulang, jadi
  timestamp yang di-hardcode langsung meleset.
- Video ini **tanpa narasi suara**, jadi YouTube tidak punya transkrip untuk
  diindeks: deskripsi inilah satu-satunya teks yang terbaca mesin.
- Direkam ulang di tampilan baru (Justmart v2) oleh `make faq-video`, di toko
  contoh "Toko Sinar Jaya" (`justdev faq-shop`), bukan data toko sungguhan.
- Thumbnail: `thumbnail.jpg` (varian **a**): langkah Periksa, baris hijau Baru
  di samping satu baris merah Salah, kait "UNGGAH SEKALI". Varian **b** memakai
  impor ulang file yang sama (baris berbatch dilewati) dengan kait "ISI NO.
  BATCH"; pakai itu kalau kaitnya mau dibuat dari stok dobel.
