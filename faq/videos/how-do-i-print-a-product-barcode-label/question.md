# Bagaimana cara mencetak label barcode produk?

**Buka produknya, klik Cetak barcode. Barcode yang dicetak memakai SKU produk
itu, jadi hasil cetakannya pasti terbaca waktu discan di Kasir. Untuk banyak
produk sekaligus: pilih di daftar Produk, lalu Cetak label.**

[Lihat videonya](tutorial.webm) · Juga ada di Panduan: **Produk › Mencetak label barcode**.

## Ringkasnya

Di Justmart **barcode produk adalah SKU-nya**. Tidak ada kolom barcode
tersendiri, dan itu memang disengaja: Kasir mencari barang dengan mencocokkan
SKU persis, jadi label yang dicetak dari katalog dijamin ketemu barangnya. Kalau
ada dua kode yang berbeda (satu untuk dicetak, satu untuk discan), cepat atau
lambat keduanya akan berbeda isi.

Satu label berisi tiga hal saja:

- **nama produk**,
- **barcode** dari SKU, dengan SKU-nya ikut tercetak di bawahnya (kalau scanner
  gagal membaca, kodenya masih bisa diketik),
- **harga** dari satuan yang Anda pilih.

Label **tidak memuat harga modal**, jadi kasir pun boleh mencetaknya.

Selain **Barcode** ada pilihan **QR**: isinya sama (SKU), tetapi hanya terbaca
scanner 2D (kamera atau imager); scanner laser biasa tidak bisa.

## Dua tujuan cetak

| | Printer termal | Kertas A4 |
|---|---|---|
| Keluar di mana | printer struk komputer ini (printer yang sama dipakai Kasir) | printer biasa (inkjet/laser) lewat dialog cetak browser |
| Kertas | kertas struk 58 mm atau 80 mm | kertas stiker A4 |
| Bentuknya | satu label per potong, terpotong sendiri | banyak label dalam satu halaman, paling banyak 6 per baris |
| Batas panjang SKU | **ada**: lihat tabel di bawah | tidak ada |
| Butuh setelan printer | ya, di **Pengaturan ▸ Pencetakan** | tidak |

Kalau printer termal toko belum diatur, **Kertas A4** tetap bisa dipakai:
jalurnya tidak lewat server sama sekali.

## Caranya (satu produk)

1. Buka **Produk** (di apotek namanya **Obat**), lalu klik produknya.
2. Klik **Cetak barcode**.
3. **Harga yang ditampilkan**: pilih satuannya. Harga di label ikut satuan ini,
   jadi label untuk box memuat harga box, bukan harga per butir.
4. **Jumlah**: berapa label yang sama, paling banyak 100 sekali cetak.
5. Pilih **Barcode** atau **QR**, lalu **Printer termal** atau **Kertas A4**.
   Untuk Kertas A4 muncul isian **Per baris**.
6. Lihat **pratinjau**: itu yang akan tercetak.
7. Klik **Cetak**. Printer termal menjawab "N label dikirim ke printer".

## Banyak produk sekaligus

Di daftar **Produk**, centang produk-produknya (pilihan tetap ada saat pindah
halaman, mencari, atau memfilter), lalu klik **Cetak label (N)**. Atur jumlah
per produk, satuannya per baris bila perlu, lalu **Cetak N label**. Paling banyak
**300 label** sekali cetak; kalau lebih, Justmart tidak mencetak sebagian,
kurangi jumlahnya atau cetak bertahap.

## Setelah dicetak

Mencetak label **tidak mengubah data apa pun**: stok, harga, dan riwayat tidak
tersentuh. Jadi aman diulang berapa kali pun.

Yang perlu diingat: harga di label adalah harga **saat dicetak**. Kalau nanti
harga jualnya diubah, label lama di rak jadi salah: cetak ulang labelnya.

Semua peran boleh mencetak: **Pemilik, Admin, Kasir, dan Apoteker**.

## Kalau tidak bisa dicetak

Printer termal yang menolak memberi tahu alasannya dengan judul **"Label tidak
dapat dicetak"**:

| Pesan | Artinya | Perbaikannya |
|---|---|---|
| **SKU … terlalu panjang untuk barcode yang bisa dipindai di kertas 58 mm** | barcode-nya lebih lebar dari kertas struk | pakai kertas 80 mm, perpendek SKU-nya, atau cetak lewat **Kertas A4** |
| SKU-nya memuat karakter yang tidak bisa dicetak | SKU berisi huruf beraksen, emoji, atau karakter aneh | pakai huruf, angka, dan tanda baca biasa (`A-Z`, `0-9`, `-`, `.`, `/`) |
| Pesan tentang printer belum diatur | printer termal belum disetel | atur di **Pengaturan ▸ Pencetakan**, atau pakai **Kertas A4** |

Kalau SKU-nya memang tidak bisa dijadikan barcode, jendela cetak sudah
memperingatkan sebelum Anda mencoba; di cetak banyak, produk itu dilewati dan
disebutkan.

## Berapa panjang SKU yang muat?

Lebar barcode tergantung jumlah karakter SKU, dan kertas struk itu sempit:

| Kertas | Muat dengan nyaman | Paling panjang |
|---|---|---|
| 58 mm | **12 karakter** | 14 karakter |
| 80 mm | **21 karakter** | 23 karakter |

Untuk SKU yang lebih pendek, garis barcode-nya otomatis dibuat lebih tebal:
makin tebal garisnya, makin gampang discan. Jadi **SKU pendek bukan cuma muat,
tapi juga lebih enak dibaca scanner.**

Kalau katalog Anda memakai SKU panjang dan tidak ingin diubah, **Kertas A4**
tidak punya batas ini.

## Kenapa ditolak, bukan dipaksakan

Kalau barcode-nya lebih lebar dari kertas, printer termal tidak memberi
peringatan apa-apa: dia **memotong** gambarnya. Hasilnya stiker yang kelihatan
normal, tertempel rapi di rak, dan **tidak terbaca sama sekali** waktu discan di
kasir. Kesalahan seperti itu baru ketahuan berminggu-minggu kemudian, di depan
antrean pembeli.

Karena itu Justmart memilih menolak dengan alasan yang jelas daripada mencetak
label yang tampak benar tapi tidak bisa dipindai.
