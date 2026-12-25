package browser

import (
	"context"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	authv1 "github.com/justmart/backend/gen/auth_iface/v1"
	inventoryv1 "github.com/justmart/backend/gen/inventory_iface/v1"
	warehousev1 "github.com/justmart/backend/gen/warehouse_iface/v1"
)

// v2.1.1 stock fixes (card BF1): Tambah batch with an expiry already past,
// Aktifkan lagi on an archived warehouse, the transfer form's warehouse
// choices for someone who only asks, Ubah kedaluwarsa on the Batch list, and
// the menu's words for Mutasi stok / Pindah stok.

func bf1Shot(p *san_e2e.Page, name string) {
	var ok bool
	p.Evaluate(`new Promise((r) => setTimeout(() => r(true), 450))`, &ok)
	stinShot(p, "bf1-"+name)
}

// bf1Yesterday is yesterday as typed on a pack: DD/MM/YYYY.
func bf1Yesterday() string { return time.Now().AddDate(0, 0, -1).Format("02/01/2006") }

func bf1AddBatch(t *testing.T, p *san_e2e.Page, prod *inventoryv1.Product, lot, expiry string) san_e2e.Locator {
	t.Helper()
	p.Goto("/inventory/batches")
	p.Role("button", "Tambah batch").First().Click()
	dlg := p.TestID("add-batch-dialog")
	san_e2e.Expect(dlg).ToBeVisible()
	dlg.TestID("add-batch-product").Fill(prod.GetSku())
	dlg.Role("button", "/^"+prod.GetName()+"/").Click()
	dlg.TestID("add-batch-qty").Fill("3")
	dlg.TestID("add-batch-number").Fill(lot)
	dlg.TestID("add-batch-expiry").Fill(expiry)
	return dlg
}

// A pharmacy's Tambah batch refuses an expiry already past on the field (as
// Terima barang does); a shop's only warns and saves.
//
// acceptance: ADDBATCH-9
func TestV2BF1_AddBatchPastExpiry(t *testing.T) {
	t.Parallel()
	t.Run("pharmacy", func(t *testing.T) {
		t.Parallel()
		s := NewShop(t, V2(), Business("pharmacy"))
		m := marker()
		prod := s.Product(t, "PX"+m, "Amoxicillin "+m, "strip", 12000)
		p := s.Page(t, stkAdmin(t, s, "Admin "+m), s.MainWarehouse)
		dlg := bf1AddBatch(t, p, prod, "OLD-"+m, bf1Yesterday())
		dlg.Role("button", "Simpan batch").Click()
		san_e2e.Expect(dlg.Text("Tanggal ini sudah lewat. Batch yang sudah kedaluwarsa tidak boleh ditambahkan.")).ToBeVisible()
		bf1Shot(p, "addbatch-past-pharmacy-1280")
		if n := len(stkLots(t, s, s.MainWarehouse, prod)); n != 0 {
			t.Fatalf("the refused lot was made (%d lots)", n)
		}
	})
	t.Run("retail", func(t *testing.T) {
		t.Parallel()
		s := NewShop(t, V2())
		m := marker()
		prod := s.Product(t, "RX"+m, "Roti Tawar "+m, "pcs", 15000)
		tok := stkAdmin(t, s, "Admin "+m)
		ph := s.Page(t, tok, s.MainWarehouse, Phone())
		dlg := bf1AddBatch(t, ph, prod, "OLD-"+m, bf1Yesterday())
		san_e2e.Expect(dlg.TestID("add-batch-expiry-warn")).ToHaveText("Batch ini sudah kedaluwarsa dan tidak akan bisa dijual.")
		NoSideScroll(t, ph)
		bf1Shot(ph, "addbatch-past-retail-390")
		dlg.Role("button", "Simpan batch").Click()
		san_e2e.Expect(ph.Text("Batch " + prod.GetName() + " ditambahkan")).ToBeVisible()
		if got := stkLots(t, s, s.MainWarehouse, prod)["OLD-"+m]; got != 3 {
			t.Fatalf("the shop's lot holds %d, want 3", got)
		}
	})
}

// Aktifkan lagi: an archived warehouse comes back from its row "..." (list,
// desktop) and from its page's main button (phone).
//
// acceptance: WAREHOUSE-19
func TestV2BF1_WarehouseActivateAgain(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	ctx := context.Background()
	a := s.Warehouse(t, "AA"+m[len(m)-4:], "Cabang Lama "+m)
	b := s.Warehouse(t, "AB"+m[len(m)-4:], "Gudang Tutup "+m)
	for _, w := range []Warehouse{a, b} {
		rpc(s.As.Warehouses.ArchiveWarehouse(ctx, connect.NewRequest(&warehousev1.ArchiveWarehouseRequest{Id: w.ID}))).Must(t, "ArchiveWarehouse")
	}
	active := func(id string) bool {
		r := rpc(s.As.Warehouses.GetWarehouse(ctx, connect.NewRequest(&warehousev1.GetWarehouseRequest{Id: id}))).Must(t, "GetWarehouse")
		return r.GetWarehouse().GetActive()
	}

	p := s.OwnerPage(t)
	p.Goto("/warehouses")
	p.TestID("quick-all").Click()
	p.Role("button", "Aksi untuk "+a.Name).Click()
	san_e2e.Expect(p.Role("menuitem", "Arsipkan")).ToHaveCount(0)
	san_e2e.Expect(p.Role("menuitem", "Aktifkan lagi")).ToBeVisible()
	bf1Shot(p, "warehouse-activate-menu-1280")
	p.Role("menuitem", "Aktifkan lagi").Click()
	ask := p.Role("alertdialog", "")
	san_e2e.Expect(ask).ToContainText("Aktifkan lagi " + a.Name + "?")
	ask.Role("button", "Aktifkan lagi").Click()
	san_e2e.Expect(p.Text(a.Name + " aktif lagi")).ToBeVisible()
	if !active(a.ID) {
		t.Fatalf("%s is still archived", a.Name)
	}

	ph := s.OwnerPage(t, Phone())
	ph.Goto("/warehouses/" + b.ID)
	main := ph.Role("button", "Aktifkan lagi").First()
	san_e2e.Expect(main).ToBeVisible()
	NoSideScroll(t, ph)
	bf1Shot(ph, "warehouse-activate-page-390")
	main.Click()
	ph.Role("alertdialog", "").Role("button", "Aktifkan lagi").Click()
	san_e2e.Expect(ph.Text(b.Name + " aktif lagi")).ToBeVisible()
	if !active(b.ID) {
		t.Fatalf("%s is still archived", b.Name)
	}
}

// Someone who only asks (a Kasir) cannot pair two warehouses that are not
// theirs: once Dari is another warehouse, Ke offers only their own.
//
// acceptance: TRANSFER-31
func TestV2BF1_CashierTransferChoices(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	toko := s.Warehouse(t, "TK"+m[len(m)-4:], "Toko Depan "+m)
	gudang := s.Warehouse(t, "GD"+m[len(m)-4:], "Gudang Belakang "+m)
	lain := s.Warehouse(t, "LN"+m[len(m)-4:], "Cabang Lain "+m)
	cashier := s.User(t, authv1.Role_ROLE_CASHIER, "Kasir Toko "+m, toko)
	tok := s.Login(t, cashier.Email, cashier.Password)

	for _, phone := range []bool{false, true} {
		opts := []PageOption{}
		size := "1280"
		if phone {
			opts, size = append(opts, Phone()), "390"
		}
		p := s.Page(t, tok, toko.ID, opts...)
		p.Goto("/inventory/transfers")
		p.Role("button", "Minta stok").First().Click()
		dlg := p.Role("dialog", "")
		san_e2e.Expect(dlg).ToBeVisible()
		stkPickWarehouse(p, dlg, "from", gudang)
		p.TestID("to").Role("combobox", "").First().Click()
		san_e2e.Expect(p.TestID("to-" + toko.Code)).ToBeVisible()
		san_e2e.Expect(p.TestID("to-" + lain.Code)).ToHaveCount(0)
		san_e2e.Expect(p.TestID("to-" + gudang.Code)).ToHaveCount(0)
		bf1Shot(p, "transfer-cashier-to-"+size)
		p.Press("Escape")
	}
}

// Ubah kedaluwarsa from the Batch list's row "..." (desktop): the product
// page's dialog, the reason kept, the new date on the lot.
//
// acceptance: STOCK-25
func TestV2BF1_BatchListEditExpiry(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	prod := s.Product(t, "EX"+m, "Susu UHT "+m, "pcs", 8000)
	// The lot expires within the month, so the list's default chip (Perlu
	// tindakan) shows it.
	lot := stkLot(t, s, s.MainWarehouse, prod, "EXP-"+m, stkDay(20), 6, 5000)
	tok := stkAdmin(t, s, "Admin "+m)
	want := time.Now().AddDate(0, 0, 90).Format("2006-01-02")

	p := s.Page(t, tok, s.MainWarehouse)
	p.Goto("/inventory/batches")
	p.Role("button", "Aksi untuk batch EXP-"+m).Click()
	p.Role("menuitem", "Ubah kedaluwarsa").Click()
	dlg := p.Role("dialog", "Ubah kedaluwarsa")
	san_e2e.Expect(dlg).ToBeVisible()
	dlg.CSS(`input[type="date"]`).Fill(want)
	dlg.Placeholder("mis. salah ketik saat terima, sudah cek kemasan").Fill("Salah ketik saat terima")
	bf1Shot(p, "batch-edit-expiry-1280")
	dlg.Role("button", "Simpan kedaluwarsa").Click()
	san_e2e.Expect(p.Text("Kedaluwarsa diperbarui")).ToBeVisible()
	got := rpc(s.As.Batches.GetBatch(context.Background(), connect.NewRequest(&inventoryv1.GetBatchRequest{Id: lot.GetId()}))).Must(t, "GetBatch")
	if d := got.GetBatch().GetExpiryDate(); d != want {
		t.Fatalf("lot expiry %s, want %s", d, want)
	}
	// Phones: a lot's card has no "..." (Koreksi stok is not there either);
	// the card opens the product's Batch tab, whose pencil is this dialog.
}

// The menu names Mutasi stok and Pindah stok as their pages do.
//
// acceptance: MENU-8
func TestV2BF1_MenuStockWords(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	p := s.OwnerPage(t)
	p.Goto("/inventory/movements")
	san_e2e.Expect(p.TestID("nav-inventory")).ToBeVisible()
	menu := layMenu(t, p, `nav[aria-label="Navigasi utama"]`)
	inv := strings.Join(menu["nav-inventory"], "|")
	for _, want := range []string{"/inventory/movements=Mutasi stok", "/inventory/transfers=Pindah stok"} {
		if !strings.Contains(inv, want) {
			t.Errorf("Inventori menu %q lacks %q", inv, want)
		}
	}
	san_e2e.Expect(p.Role("heading", "Mutasi stok").First()).ToBeVisible()
	bf1Shot(p, "menu-stock-words-1280")
}
