# YouTube

## Judul (pilih satu)

1. **Cara Cetak Label Barcode Produk Sendiri** (36)
2. **Belum Punya Barcode? SKU Produk Sudah Jadi Barcode** (51)
3. **Cetak Label Harga + Barcode Langsung dari Aplikasi** (51)

Pilihan 1 paling aman: kata kunci di depan, tanpa nama merek, dan persis
pertanyaan yang diketik orang.

## Deskripsi

```
Buka produknya, klik Cetak barcode. Barcode yang dicetak adalah SKU produk itu,
jadi labelnya pasti terbaca waktu discan di Kasir. Tidak perlu kolom barcode
tersendiri.

SATU LABEL BERISI
Nama produk, barcode dari SKU (dengan SKU tercetak di bawahnya), dan harga dari
satuan yang dipilih. Tidak ada harga modal, jadi kasir pun boleh mencetak.

LANGKAHNYA
1. Buka Produk (di apotek: Obat), klik produknya.
2. Klik Cetak barcode.
3. Pilih satuan harga, jumlah label (paling banyak 100), Barcode atau QR.
4. Pilih Printer termal (printer struk) atau Kertas A4 (kertas stiker, printer
   biasa, paling banyak 6 label per baris).
5. Klik Cetak.

BANYAK PRODUK SEKALIGUS
Di daftar Produk, centang produk-produknya, lalu Cetak label. Jumlah per produk
bisa diatur; paling banyak 300 label sekali cetak.

QR ATAU BARCODE
Isinya sama, yaitu SKU. QR hanya terbaca scanner 2D (kamera atau imager);
scanner laser biasa hanya membaca barcode.

SKU TERLALU PANJANG
Kertas struk 58 mm muat SKU sekitar 12 karakter, 80 mm sekitar 21. SKU yang
lebih panjang ditolak dengan alasannya ("Label tidak dapat dicetak ... terlalu
panjang untuk barcode yang bisa dipindai di kertas 58 mm"), karena printer
termal akan memotong barcode-nya diam-diam dan labelnya tidak bisa dipindai.
Cetak lewat Kertas A4 (tanpa batas ini) atau perpendek SKU-nya.

Mencetak label tidak mengubah data apa pun. Harga di label adalah harga saat
dicetak: kalau harga jual diubah, cetak ulang labelnya.

Video ini rekaman aplikasi yang benar-benar berjalan, bukan animasi.
```

## Tag

```
cetak barcode produk, label barcode, label harga, barcode SKU, cetak label harga,
QR code produk, printer termal, printer struk, kertas stiker, barcode toko,
barcode apotek, aplikasi kasir, aplikasi apotek, POS Indonesia, justmart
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
- Istilah yang mungkin diketik orang ("label harga", "kertas stiker", "printer
  termal", "SKU", "QR") sengaja muncul di deskripsi.
- Printer termal di rekaman adalah printer tiruan (penerima TCP di toko
  contoh), jadi "label dikirim ke printer" sungguhan terjadi tanpa kertas.
- Thumbnail: `thumbnail.jpg` (varian **a**): pratinjau label, kait "SKU =
  BARCODE". Varian **b** memakai penolakan SKU kepanjangan (toast merah) dengan
  kait "SKU PENDEK"; pakai itu kalau kaitnya mau dibuat dari kesalahannya.
