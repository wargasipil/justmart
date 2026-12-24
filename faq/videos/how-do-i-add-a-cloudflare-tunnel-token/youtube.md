# YouTube

## Judul (pilih satu)

1. **Cara Mengisi Token Tunnel Cloudflare di Pengaturan** (47)
2. **Buka Aplikasi Toko dari Luar, Tanpa Setting Router** (52)
3. **Akses Toko dari Rumah: Isi Token Tunnel Cloudflare** (51)

Pilihan 1 paling aman: kata kunci di depan, tanpa nama merek, dan persis
pertanyaan yang diketik orang yang sudah tahu istilahnya. Pilihan 2 dipakai
kalau kaitnya mau dibuat dari kebutuhannya, bukan dari nama fiturnya: orang
yang mencari "akses aplikasi kasir dari luar" belum tentu tahu kata "tunnel".

## Deskripsi

```
Buka Pengaturan ▸ Akses jarak jauh, tempel tokennya saja, klik Simpan, lalu
jalankan ulang Justmart. Tidak ada file yang perlu diedit, dan hanya Pemilik
yang bisa membuka Pengaturan.

Tunnel Cloudflare membuat aplikasi toko bisa dibuka dari luar (dari rumah, dari
HP, dari cabang lain) lewat satu alamat internet, tanpa IP publik dan tanpa port
forwarding di router. Ini jalan keluar untuk internet toko yang memakai CGNAT.

LANGKAHNYA
1. Buka Pengaturan ▸ Akses jarak jauh. Kalau belum pernah diisi, statusnya mati.
2. Tempel token tunnel di kolom Token tunnel.
3. Klik Simpan.
4. Jalankan ulang Justmart.

YANG DIISI HANYA TOKENNYA
Di Cloudflare (bagian Install connector) Anda mendapat satu baris perintah
seperti: cloudflared.exe service install eyJhIj...
Yang diisi hanya bagian panjang setelah kata install. Kalau seluruh barisnya
ditempel, Justmart menolaknya: "Isi tokennya saja (32 karakter atau lebih, tanpa
spasi)", dan tidak ada yang tersimpan.

SETELAH DISIMPAN
- Tunnel baru menyala setelah Justmart dijalankan ulang.
- Tokennya tidak ditampilkan utuh lagi, hanya potongannya.
- Jalan pertama setelah itu mengunduh cloudflared.exe, jadi butuh internet.
- Untuk mematikan: Hapus token, lalu jalankan ulang.

KALAU TIDAK MENYALA
- "Memakai token dari environment variable": ada JUSTMART_CLOUDFLARE_TUNNEL_TOKEN
  di komputer itu, dan itu menang. Hapus variable-nya.
- "Dimatikan lewat environment variable": variable itu berisi off.
- "Tunnel otomatis baru tersedia di Windows": server Docker/Linux, jalankan
  cloudflared sendiri.
- Sudah dijalankan ulang tapi alamatnya tidak terbuka: arahkan Public hostname
  tunnel itu ke http://localhost:8080 (atau port yang dipakai) di Cloudflare.

Alamatnya publik, jadi login tetap wajib: pastikan password Pemilik kuat. Kasir
di dalam toko tetap memakai jaringan lokal, dan kalau tunnel gagal, toko tetap
bisa berjualan.

Video ini rekaman aplikasi yang benar-benar berjalan, bukan animasi. Token di
video adalah token contoh yang tidak berlaku.
```

## Tag

```
cloudflare tunnel, token tunnel, akses aplikasi dari luar, remote access toko,
tanpa port forwarding, CGNAT, buka aplikasi kasir dari rumah, cloudflared,
zero trust, pengaturan aplikasi, aplikasi kasir, aplikasi apotek, POS Indonesia,
justmart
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
- Istilah teknis yang mungkin diketik orang ("cloudflared", "CGNAT", "port
  forwarding", "zero trust") sengaja disebut lengkap, walaupun tidak semuanya
  muncul di layar. Nama variable **JUSTMART_CLOUDFLARE_TUNNEL_TOKEN** ditulis
  utuh: orang yang kena kasus itu akan mencarinya persis begitu.
- Token yang ditempel di video adalah token contoh (JSON bohongan), bukan
  kredensial sungguhan; toko rekamannya tidak pernah membuka tunnel.
- Thumbnail: `thumbnail.jpg` (varian **a**): kolom token berisi seluruh baris
  perintah dan **ditolak**, kait "TOKEN SAJA". Varian **b** memakai pemberitahuan
  "Jalankan ulang Justmart" dengan kait "JALANKAN ULANG"; pakai itu kalau yang
  mau ditekankan adalah anggapan bahwa menyimpan saja sudah cukup.
