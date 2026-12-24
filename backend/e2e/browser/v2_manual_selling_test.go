package browser

import (
	"testing"

	"github.com/wargasipil/san_e2e"
)

// The selling pages of the manual (card UM2) in both builds, at 1280 and
// 390 px: each opens with its screenshots loaded and the phone page never
// scrolls sideways; Resep is in the apotek build only.
//
// acceptance: MAN-12
func TestManual_SellingPagesInBothBuilds(t *testing.T) {
	t.Parallel()
	pages := []struct{ slug, heading string }{
		{"dasbor", "Dasbor Kasir"},
		{"kasir", "Menjual tempo (bayar nanti)"},
		{"pesanan", "Refund (pengembalian barang)"},
		{"pelanggan", "Melihat dan menagih piutang"},
		{"shift-kasir", "Laporan shift"},
		{"analitik", "Memilih periode dan tampilan"},
		{"resep", "Menulis resep baru"},
	}
	for _, c := range []struct {
		business, base string
		pharmacy       bool
	}{
		{"pharmacy", "/manual/apotek", true},
		{"retail", "/manual/toko", false},
	} {
		t.Run(c.business, func(t *testing.T) {
			t.Parallel()
			s := NewShop(t, V2(), Business(c.business), WithManual())
			p := s.OwnerPage(t)
			ph := s.OwnerPage(t, Phone())
			for _, pg := range pages {
				if pg.slug == "resep" && !c.pharmacy {
					p.Goto(c.base + "/resep")
					san_e2e.Expect(p.Text("Halaman tidak ditemukan").First()).ToBeVisible()
					continue
				}
				p.Goto(c.base + "/" + pg.slug)
				san_e2e.Expect(p.Role("heading", pg.heading).First()).ToBeVisible()
				manShotsLoaded(t, p, false)

				ph.Goto(c.base + "/" + pg.slug)
				san_e2e.Expect(ph.Role("heading", pg.heading).First()).ToBeVisible()
				manShotsLoaded(t, ph, true)
				NoSideScroll(t, ph)
			}
		})
	}
}
