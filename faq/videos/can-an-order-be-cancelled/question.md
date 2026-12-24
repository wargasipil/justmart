# Pesanan yang sudah selesai, bisa dibatalkan?

**Bisa, lewat Refund di halaman pesanannya (menu ⋯), paling lama 7 hari setelah
transaksi (bawaan; Pemilik bisa mengubahnya), dan hanya oleh Pemilik atau Admin.
Pesanannya tidak dihapus: statusnya berubah jadi Dikembalikan, lengkap dengan
alasannya.**

[Lihat videonya](tutorial.webm) · Juga ada di Panduan: **Riwayat pesanan › Refund**.

## Ringkasnya

Yang dibatalkan di sini adalah **transaksi yang sudah diselesaikan di Kasir**:
yang sudah punya nomor `INV-…` dan sudah masuk **Riwayat pesanan** dengan status
**Selesai** (atau **Belum lunas** untuk penjualan tempo).

Membatalkannya **bukan menghapusnya**. Pesanan itu tetap ada di riwayat, dengan:

- status **Dikembalikan**,
- **jumlah yang dikembalikan** dan **alasan** yang Anda tulis,
- keterangan **Kembali ke stok: Ya / Tidak**.

Itu disengaja. Nomor `INV-…` sudah terlanjur dipakai dan mungkin sudah tercetak
di struk pelanggan; kalau barisnya dihapus, nomor itu hilang tanpa penjelasan
dan tidak ada lagi jejak siapa membatalkan apa.

**Yang tidak bisa dilakukan: refund sebagian.** Refund selalu satu pesanan
penuh. Kalau pelanggan hanya mengembalikan satu barang dari lima, refund seluruh
pesanannya lalu buat transaksi baru berisi empat barang yang jadi dibeli.

### Ini beda dengan keranjang yang belum dibayar

Keranjang di Kasir yang **belum dibayar** bukan pesanan yang selesai: stoknya
belum berkurang dan uangnya belum tercatat. Hapus saja barangnya di Kasir, tidak
perlu refund.

## Caranya

1. Buka **Riwayat pesanan**, lalu klik pesanannya.
2. Klik **⋯** (aksi lain) di kanan atas, lalu **Refund**.
3. Isi **Alasan**, misalnya "pelanggan salah beli". Alasan wajib diisi dan ikut
   tersimpan di pesanannya.
4. Tentukan **Kembalikan barang ke stok**: ini keputusan yang penting, lihat di
   bawah.
5. Klik **Refund**.

## Sakelar "Kembalikan barang ke stok"

| Posisi | Artinya | Dipakai kalau |
|---|---|---|
| **Nyala** (bawaan) | barangnya masuk lagi ke stok, ke **batch yang sama** dengan waktu dijual | barangnya benar-benar kembali ke toko dan masih layak dijual |
| **Mati** | hanya uangnya yang dikembalikan; stok tidak berubah | kemasan rusak atau sudah dibuka, barangnya tidak kembali, atau hanya salah harga |

Di apotek, kalau sakelar nyala dan penjualannya memakai resep, **jumlah obat yang
sudah diberikan pada resep ikut dikembalikan**, jadi sisa resep pasien kembali
seperti semula. Kalau mati, obat dianggap tetap dibawa pasien dan resepnya tidak
berubah.

## Setelah di-refund

- **Refund tercatat pada hari refund**, bukan hari penjualan: Analitik dan Kas &
  bank mencatatnya di hari refund dilakukan, jadi laporan hari-hari yang sudah
  lewat tidak berubah.
- Untuk penjualan **tempo**, hanya uang yang sudah diterima (uang muka dan
  cicilan) yang dikembalikan; sisa tagihannya dihapus.
- Pesanan itu bisa dicari lewat status **Dikembalikan** di Riwayat pesanan,
  nomornya tetap utuh.
- Struknya masih bisa dicetak ulang dari halaman pesanan.
- Kalau stoknya dikembalikan, barangnya masuk lagi ke batch asalnya, jadi
  tanggal kedaluwarsanya tetap benar, bukan jadi barang baru.

## Kalau Refund tidak ada di menu

| Keadaan | Kenapa | Yang bisa dilakukan |
|---|---|---|
| Pesanan sudah **lebih dari 7 hari** | batas refund (bawaan 7 hari) sejak transaksi; halaman pesanan menulis "Refund hanya dalam 7 hari setelah transaksi." | Pemilik bisa mengubah batasnya di **Pengaturan ▸ Umum ▸ Batas waktu refund** (0 = tanpa batas), atau tangani manual: koreksi stok kalau barangnya kembali, dan catat uangnya di Kas & bank |
| Status sudah **Dikembalikan** | satu pesanan hanya bisa di-refund sekali | tidak ada yang perlu dilakukan, refundnya sudah tercatat |
| Anda masuk sebagai **Kasir** atau **Apoteker** | refund menyangkut uang dan stok sekaligus, jadi dibatasi ke Pemilik dan Admin | minta Pemilik atau Admin yang melakukannya |
| Status **Dibatalkan** | belum pernah jadi penjualan | tidak perlu di-refund |

## Kenapa ada batas waktu

Seminggu cukup untuk kebanyakan pengembalian: pelanggan yang salah beli atau
barangnya ternyata cacat biasanya kembali dalam beberapa hari. Batas ini menjaga
supaya transaksi lama tidak dibatalkan tanpa sengaja, misalnya pesanan yang
salah diklik berbulan-bulan kemudian. Kalau toko Anda memang menerima
pengembalian lebih lama, Pemilik bisa memperpanjangnya.
