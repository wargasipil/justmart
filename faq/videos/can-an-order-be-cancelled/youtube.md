# YouTube

## Judul (pilih satu)

1. **Cara Membatalkan Pesanan yang Sudah Selesai** (43)
2. **Salah Transaksi di Kasir? Begini Cara Refund-nya** (46)
3. **Refund Pesanan: Uang Kembali, Stok Ikut Balik** (44)

Pilihan 1 paling aman: kata kunci di depan, tanpa nama merek, dan persis
pertanyaan yang diketik orang. Pilihan 2 dipakai kalau kaitnya mau dibuat dari
kesalahannya, bukan dari langkahnya.

## Deskripsi

```
Pesanan yang sudah selesai bisa dibatalkan lewat Refund di halaman pesanannya
(menu titik tiga), paling lama 7 hari setelah transaksi, dan hanya oleh Pemilik
atau Admin.

Membatalkan bukan berarti menghapus. Pesanannya tetap ada di riwayat dengan
status Dikembalikan, lengkap dengan jumlah, alasan, dan keterangan apakah
barangnya kembali ke stok. Nomor INV yang sudah tercetak di struk pelanggan tidak
boleh hilang begitu saja.

LANGKAHNYA
1. Buka Riwayat pesanan, lalu klik pesanannya.
2. Klik menu titik tiga di kanan atas, lalu Refund.
3. Isi Alasan, misalnya pelanggan salah beli. Alasan wajib dan ikut tersimpan.
4. Tentukan sakelar Kembalikan barang ke stok.
5. Klik Refund.

SAKELAR KEMBALIKAN BARANG KE STOK
Nyala: barangnya masuk lagi ke stok, ke batch yang sama dengan waktu dijual,
jadi tanggal kedaluwarsanya tetap benar. Pakai ini kalau barangnya benar-benar
kembali ke toko dan masih layak dijual.
Mati: hanya uangnya yang dikembalikan, stok tidak berubah. Pakai ini kalau
kemasannya rusak atau sudah dibuka, barangnya tidak kembali, atau yang salah
cuma harganya.
Di apotek, kalau sakelarnya nyala, jumlah obat yang sudah diberikan pada resep
ikut dikembalikan sehingga sisa resep pasien kembali seperti semula.

REFUND SELALU SATU PESANAN PENUH
Tidak ada refund sebagian. Kalau pelanggan hanya mengembalikan satu barang dari
lima, refund seluruh pesanannya lalu buat transaksi baru berisi empat barang
yang jadi dibeli.

SETELAH DI-REFUND
Refund tercatat di hari refund dilakukan, di Analitik maupun Kas dan bank, jadi
laporan hari-hari yang sudah lewat tidak berubah. Untuk penjualan tempo, hanya
uang yang sudah diterima yang dikembalikan; sisa tagihannya dihapus. Pesanan itu
bisa dicari lewat status Dikembalikan di Riwayat pesanan, dan struknya masih bisa
dicetak ulang.

KALAU REFUND TIDAK ADA DI MENU
- Pesanan sudah lebih dari 7 hari. Pemilik bisa mengubah batasnya di
  Pengaturan ▸ Umum ▸ Batas waktu refund (0 = tanpa batas).
- Status sudah Dikembalikan: satu pesanan hanya bisa di-refund sekali.
- Anda masuk sebagai Kasir atau Apoteker: minta Pemilik atau Admin.
- Status Dibatalkan: belum pernah jadi penjualan, tidak perlu refund.

Keranjang di Kasir yang belum dibayar bukan pesanan yang selesai: stoknya belum
berkurang dan uangnya belum tercatat. Hapus saja barangnya, tidak perlu refund.

Video ini rekaman aplikasi yang benar-benar berjalan, bukan animasi.
```

## Tag

```
batal pesanan, refund pesanan, cara refund, batalkan transaksi kasir, retur
penjualan, uang kembali, stok kembali, salah input kasir, riwayat pesanan,
aplikasi kasir, aplikasi apotek, manajemen stok, POS Indonesia, justmart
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
- Kata **"retur"** sengaja ada di tag walaupun di aplikasi Retur ke pemasok adalah
  fitur lain. Orang mencari dengan kata itu, dan deskripsi ini yang meluruskan
  bedanya.
- Thumbnail: `thumbnail.jpg` (varian **a**): jendela Refund dengan alasan terisi
  dan sakelar "Kembalikan barang ke stok", kait "UANG KEMBALI". Varian **b**
  memakai hasil akhirnya (pesanan berstatus Dikembalikan beserta alasannya)
  dengan kait "batal bukan hapus"; pakai itu kalau videonya tayang berdampingan
  dengan video kasir.
