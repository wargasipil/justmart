package browser

import (
	"testing"

	"github.com/wargasipil/san_e2e"
)

// The back-office pages of the manual (card UM3) in both builds, at 1280 and
// 390 px: stock, buying, money, settings and the account pages open at a task
// section with their screenshots loaded, and the phone page never scrolls
// sideways. Tampilan lama has no screenshot (the tool photographs the new
// screens only).
//
// acceptance: MAN-15
func TestManual_BackOfficePagesInBothBuilds(t *testing.T) {
	t.Parallel()
	pages := []struct{ slug, heading string }{
		{"produk", "Mencetak label barcode"},
		{"kategori", "Melihat kategori"},
		{"pabrik", "Melihat daftar pabrik"},
		{"batch", "Melihat batch dan kedaluwarsa"},
		{"mutasi-stok", "Jenis mutasi"},
		{"stok-opname", "Memulai opname"},
		{"pindah-stok", "Meminta stok dari gudang lain"},
		{"gudang", "Menambah gudang"},
		{"restok", "Kapan PO menjadi Selesai"},
		{"pemasok", "Daftar pemasok"},
		{"retur-ke-pemasok", "Menyelesaikan retur"},
		{"kesepakatan-harga", "Membuat kesepakatan"},
		{"kas-dan-bank", "Tutup buku"},
		{"laporan-keuangan", "Posisi keuangan"},
		{"pengaturan", "Cadangan"},
		{"pengguna", "Menambah pengguna"},
		{"profil", "Mengganti kata sandi"},
		{"tampilan-lama", "Mematikan Tampilan lama"},
	}
	for _, c := range []struct{ business, base string }{
		{"pharmacy", "/manual/apotek"},
		{"retail", "/manual/toko"},
	} {
		t.Run(c.business, func(t *testing.T) {
			t.Parallel()
			s := NewShop(t, V2(), Business(c.business), WithManual())
			p := s.OwnerPage(t)
			ph := s.OwnerPage(t, Phone())
			for _, pg := range pages {
				p.Goto(c.base + "/" + pg.slug)
				san_e2e.Expect(p.Role("heading", pg.heading).First()).ToBeVisible()
				ph.Goto(c.base + "/" + pg.slug)
				san_e2e.Expect(ph.Role("heading", pg.heading).First()).ToBeVisible()
				if pg.slug != "tampilan-lama" {
					manShotsLoaded(t, p, false)
					manShotsLoaded(t, ph, true)
				}
				NoSideScroll(t, ph)
			}
		})
	}
}
