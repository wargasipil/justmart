package browser

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/wargasipil/san_e2e"

	warehousev1 "github.com/justmart/backend/gen/warehouse_iface/v1"
)

// Gudang screens of frontend_v2 (/warehouses, owner only).

// acceptance: WAREHOUSE-15
func TestV2Warehouse_AddLandsOnItsPage(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	code, name := "GB"+m[len(m)-4:], "Gudang Belakang "+m

	p := s.OwnerPage(t)
	p.Goto("/warehouses")
	p.Role("button", "Tambah gudang").First().Click()
	dlg := p.Role("dialog", "")
	san_e2e.Expect(dlg).ToBeVisible()
	dlg.Label("/^Kode/").Fill(code)
	dlg.Label("/^Nama/").Fill(name)
	dlg.Label("/^Alamat/").Fill("Jl. Mawar 7, Bekasi")
	dlg.Role("button", "/^(Simpan|Tambah gudang)$/").Last().Click()

	san_e2e.Expect(p.Text(name + " ditambahkan")).ToBeVisible()
	p.ExpectURL(`/warehouses/[0-9a-f-]{36}$`)
	san_e2e.Expect(p.Role("heading", name).First()).ToBeVisible()
	san_e2e.Expect(p.Text("/" + code + "/").First()).ToBeVisible()
	san_e2e.Expect(p.Text("/Jl\\. Mawar 7, Bekasi/").First()).ToBeVisible()
}

// acceptance: WAREHOUSE-16
func TestV2Warehouse_MakeAnotherTheMainOne(t *testing.T) {
	t.Parallel()
	s := NewShop(t, V2())
	m := marker()
	w := s.Warehouse(t, "CB"+m[len(m)-4:], "Cabang Bekasi "+m)

	p := s.OwnerPage(t)
	p.Goto("/warehouses")
	p.Role("button", "Aksi untuk "+w.Name).Click()
	p.Role("menuitem", "Jadikan gudang utama").Click()
	confirm := p.Role("alertdialog", "")
	san_e2e.Expect(confirm).ToBeVisible()
	confirm.Role("button", "Jadikan utama").Click()
	san_e2e.Expect(p.Text(w.Name + " sekarang gudang utama")).ToBeVisible()

	// The Utama badge sits on the new main one only.
	newRow := p.Role("row", "").Filter(w.Name)
	san_e2e.Expect(newRow.Text("Utama")).ToBeVisible()
	oldRow := p.Role("row", "").Filter("/Gudang Utama|MAIN/")
	san_e2e.Expect(oldRow.Text("Utama")).ToHaveCount(0)

	r := rpc(s.As.Warehouses.ListWarehouses(context.Background(),
		connect.NewRequest(&warehousev1.ListWarehousesRequest{Limit: 100}))).Must(t, "ListWarehouses")
	for _, x := range r.GetWarehouses() {
		if x.GetIsDefault() != (x.GetId() == w.ID) {
			t.Fatalf("warehouse %s is_default=%v after making %s the main one", x.GetName(), x.GetIsDefault(), w.Name)
		}
	}

	// The old main one can now be archived from its "...".
	old := ""
	for _, x := range r.GetWarehouses() {
		if x.GetId() == s.MainWarehouse {
			old = x.GetName()
		}
	}
	p.Role("button", "Aksi untuk "+old).Click()
	san_e2e.Expect(p.Role("menuitem", "Arsipkan")).ToBeEnabled()
}
