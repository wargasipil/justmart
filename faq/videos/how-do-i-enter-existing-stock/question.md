# Bagaimana memasukkan stok yang sudah ada di toko?

**Pakai Impor stok di halaman Batch: unggah satu file (CSV atau Excel .xlsx)
berisi isi rak Anda sekarang. Tidak perlu membuat restok, dan tidak menimbulkan
utang ke pemasok.**

[Lihat videonya](tutorial.webm) · Juga ada di Panduan: **Batch › Mengimpor stok awal dari file**.

## Ringkasnya

Waktu pertama kali pindah dari catatan manual, barang Anda sudah ada di rak:
tinggal dicatat, bukan dibeli lagi. Itulah yang dikerjakan **Impor stok**:
setiap baris file menjadi satu **batch** baru di **gudang aktif**, dengan satu
mutasi masuk.

Yang perlu dibedakan:

| | Impor stok | Restok (pesanan ke pemasok) |
|---|---|---|
| Untuk apa | barang yang **sudah** di rak | barang yang **baru dibeli** dari pemasok |
| Pemasok | tidak ada | wajib |
| Utang / pembayaran | tidak dibuat | tercatat sebagai utang ke pemasok |
| Dokumen | tidak ada PO | PO + penerimaan barang |

Jadi jangan membuat restok fiktif hanya untuk memasukkan stok awal: Anda akan
berutang kepada pemasok yang sebenarnya tidak Anda utangi.

Beberapa hal yang perlu diketahui sebelum mulai:

- **Produknya harus sudah ada di katalog.** Barisnya dicocokkan lewat **SKU**.
  Kalau katalog masih kosong, impor katalognya dulu di halaman **Produk**
  (di apotek: **Obat**), baru impor stoknya.
- **Stok masuk ke gudang yang sedang aktif** (pilihan gudang di atas; judul
  jendelanya menulis "Impor stok ke <gudang>"). Cek dulu kalau toko Anda punya
  lebih dari satu gudang.
- **Hanya Pemilik dan Admin** yang bisa mengimpor stok.
- Batch hasil impor **tidak punya pemasok** dan tanggal terimanya **hari impor**:
  memang begitu, karena ini saldo awal, bukan pembelian.

## Caranya

1. Buka **Inventori ▸ Batch**, lalu klik **Impor stok**.
2. **Pilih file**: belum punya? Klik **Unduh templat**, isi di Excel atau Google
   Sheets, lalu pilih (atau tarik) filenya.
3. **Periksa**: aplikasi menampilkan setiap baris dengan statusnya: hijau
   **Baru**, abu-abu **Dilewati**, atau merah **Salah** beserta alasannya. Pada
   tahap ini belum ada yang tersimpan. Pilihan **Salah** menyaring baris yang
   perlu diperbaiki; **Unduh baris yang salah** memberi file berisi baris-baris
   itu saja untuk dibetulkan.
4. Klik **Impor** (jumlah batch yang siap tertulis di tombolnya). Baris yang
   salah tidak ikut.
5. **Hasil**: jumlah **Dibuat** dan **Dilewati**.

## Isi kolomnya

| Kolom | Wajib | Keterangan |
|---|---|---|
| `sku` | ya | harus sama persis dengan SKU di katalog |
| `jumlah` | ya | bilangan bulat > 0. Dalam `satuan` kalau kolom itu diisi, kalau kosong dalam **satuan dasar** |
| `satuan` | tidak | nama kemasan, misal `box`. Harus salah satu satuan produk itu. `5` + `box` (isi 100) = 500 satuan dasar |
| `modal` | tidak | harga modal **per satuan dasar**, rupiah penuh, bukan per box. Kosong = 0 |
| `no_batch` | tidak | nomor batch/lot. **Sangat disarankan diisi**: lihat di bawah |
| `kedaluwarsa` | tidak | seperti tercetak di kemasan (`0327`, `12/2027`, `31/03/2027`) atau `2027-03-31`. **Kosong = tidak kedaluwarsa** |
| `kode_pabrik` | tidak | kode pabrik pembuat batch itu (lihat halaman Pabrik) |

Nama kolom bahasa Inggris juga diterima: `quantity`, `unit`, `cost`,
`batch_number`, `expiry_date`, `manufacturer_code`.

## Kalau file diimpor dua kali

Ini bagian yang paling sering menimbulkan masalah, jadi perlakuannya sengaja
dibuat berbeda:

- Baris yang **ada `no_batch`**-nya dan batch itu sudah ada akan **dilewati**
  ("batch ini sudah ada, dilewati (tidak dobel)"). Aman diulang: stok tidak dobel.
- Baris yang **tanpa `no_batch`** akan **dibuat lagi setiap kali impor**.
  Mengimpor file yang sama dua kali berarti stoknya jadi dua kali lipat.

Karena itu isilah `no_batch` kalau ada: kalau file Anda perlu diperbaiki dan
diimpor ulang, nomor batch itulah yang menjaga Anda dari stok dobel.

Kalau sudah terlanjur dobel, betulkan lewat **Stok opname**: hitung ulang fisik
barangnya dan biarkan sistem yang menyesuaikan.

## Kalau ada baris yang salah

Impor bersifat **per baris**: satu baris salah tidak membatalkan yang lain, jadi
baris yang benar tetap masuk dan Anda tinggal memperbaiki sisanya.

| Pesan | Artinya | Perbaikannya |
|---|---|---|
| Tidak ada produk dengan SKU … | SKU-nya tidak ada di katalog | buat/impor produknya dulu, atau betulkan ketikan SKU |
| satuan "…" tidak ada untuk produk ini | nama satuan tidak cocok dengan satuan produk itu | pakai nama satuan persis seperti di produk, atau kosongkan |
| kode pabrik "…" tidak ada | kode pabriknya salah | pakai kode dari halaman Pabrik, atau kosongkan |
| sku kosong | kolom SKU kosong di baris itu | lengkapi barisnya |
| jumlah harus bilangan bulat lebih dari 0 | jumlahnya kosong, nol, minus, atau desimal | isi bilangan bulat positif |
| modal bukan angka | kolom modal berisi huruf | tulis angka saja, tanpa "Rp" |
| tanggal kedaluwarsa tidak terbaca | formatnya tidak dikenali | tulis seperti contoh di atas, atau kosongkan |
| Kolom wajib tidak ada: sku, quantity | baris judul file tidak berisi kolom itu | pakai templat yang disediakan |
| status **Dilewati** | batch dengan SKU dan no. batch itu sudah ada | tidak perlu diapa-apakan, memang sengaja dilewati |

Satu kali impor menampung sampai 5.000 baris. Kalau lebih, pecah filenya.

## Setelah impor

Stoknya langsung terpakai di seluruh aplikasi: muncul di daftar **Batch**, stok
siap di halaman produk bertambah, tercatat di **Mutasi stok**, dan barangnya
sudah bisa dijual di **Kasir**. Kalau ada tanggal kedaluwarsa, batch itu ikut
antrean FEFO: yang paling dekat kedaluwarsa terjual lebih dulu.

Aturannya dibuat ketat karena stok di Justmart adalah buku besar: setiap
perubahan tercatat sebagai mutasi dan tidak pernah dihapus. Itulah yang membuat
angka stok selalu bisa ditelusuri asalnya, termasuk saldo awal yang Anda impor
hari ini.
